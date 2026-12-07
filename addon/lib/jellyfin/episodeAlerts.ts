// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
// Episode alerts: push notifications to an installed viewing page when a followed episode airs.
import crypto from 'crypto';
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { mapWithConcurrency } from '../../utils/concurrency';
import { isDateOnly } from './calendarFeed';

const logger = consola.withTag('EpisodeAlerts');
const database: any = require('../database');
const redis: any = require('../redisClient');

const HOUR_MS = 60 * 60 * 1000;
const PREF_ID = 'episode-alerts';
const TICK_LOCK = 'episode-alerts:tick';
const GROUP_AT = 4;
const MAX_MUTED = 500;
const START_DELAY_MS = 90_000;

export type AlertMode = 'each' | 'digest';
export type AlertPage = 'own' | 'dashboard';

export interface AlertSettings {
  mode: AlertMode;
  digestHour: number;
  quietFrom: number | null;
  quietTo: number | null;
  timeZone: string;
}

export interface AlertDevice {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

interface SubscriptionRow {
  endpoint: string;
  user_uuid: string;
  profile: string;
  p256dh: string;
  auth: string;
  page: string;
  settings: string;
  digest_day: string | null;
  created_at: number;
}

interface WebPush {
  generateVAPIDKeys(): { publicKey: string; privateKey: string };
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency?: string; topic?: string },
  ): Promise<{ statusCode: number }>;
}

const webPush = (): WebPush => require('web-push');

const setting = (key: string): string => String(require('../settingsService').getSetting(key) ?? '').trim().toLowerCase();

/** Alerts need the Jellyfin server, whose calendar they read. */
export const alertsOn = (): boolean => setting('JELLYFIN_EPISODE_ALERTS') !== 'false' && setting('JELLYFIN_API_ENABLED') === 'true';

export class AlertRefusal extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Push services a browser hands out; the server only ever posts to these.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

function pushEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 1024) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    return PUSH_HOSTS.some((host) => host.test(url.hostname)) ? url.href : null;
  } catch {
    return null;
  }
}

const KEY_PART = /^[A-Za-z0-9_-]+={0,2}$/;

export function deviceOf(input: any): AlertDevice | null {
  const endpoint = pushEndpoint(input?.endpoint);
  const p256dh = input?.keys?.p256dh;
  const auth = input?.keys?.auth;
  if (!endpoint || typeof p256dh !== 'string' || typeof auth !== 'string') return null;
  if (p256dh.length > 200 || auth.length > 64 || !KEY_PART.test(p256dh) || !KEY_PART.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export const endpointOf = (value: unknown): string | null => pushEndpoint(value);

function validZone(zone: unknown): string | null {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

const hourOf = (value: unknown): number | null => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 23 ? (value as number) : null);

export function settingsOf(input: any, held?: AlertSettings): AlertSettings {
  const base: AlertSettings = held ?? { mode: 'each', digestHour: 9, quietFrom: null, quietTo: null, timeZone: 'UTC' };
  const quiet = input && 'quietFrom' in input ? [hourOf(input.quietFrom), hourOf(input.quietTo)] : [base.quietFrom, base.quietTo];
  const quietSet = quiet[0] !== null && quiet[1] !== null && quiet[0] !== quiet[1];
  return {
    mode: input?.mode === 'each' || input?.mode === 'digest' ? input.mode : base.mode,
    digestHour: hourOf(input?.digestHour) ?? base.digestHour,
    quietFrom: quietSet ? quiet[0] : null,
    quietTo: quietSet ? quiet[1] : null,
    timeZone: validZone(input?.timeZone) ?? base.timeZone,
  };
}

function storedSettings(row: SubscriptionRow): AlertSettings {
  try {
    return settingsOf(JSON.parse(row.settings));
  } catch {
    return settingsOf(null);
  }
}

const pageOf = (userUUID: string, where: AlertPage): string =>
  where === 'dashboard' ? `/dashboard/jellyfin/${encodeURIComponent(userUUID)}` : `/jellyfin-page/${encodeURIComponent(userUUID)}`;

let keys: Promise<{ publicKey: string; privateKey: string }> | null = null;

function vapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  keys ??= (async () => {
    const held = await database.getPushKeys();
    if (held) return held;
    const made = webPush().generateVAPIDKeys();
    await database.insertPushKeys(made.publicKey, made.privateKey);
    return (await database.getPushKeys()) ?? made;
  })().catch((error) => {
    keys = null;
    throw error;
  });
  return keys;
}

export async function alertsPublicKey(): Promise<string> {
  return (await vapidKeys()).publicKey;
}

/** Push services ask who is sending: the instance's https address, else a placeholder contact. */
function contact(): string {
  const host = String(process.env.HOST_NAME ?? '').trim();
  if (!host) return 'mailto:alerts@aiometadata.invalid';
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(host) ? host : `https://${host}`);
    if (url.protocol === 'https:' && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') return url.origin;
  } catch {
    /* falls through to the placeholder */
  }
  return 'mailto:alerts@aiometadata.invalid';
}

const profileColumn = (profile: string | null | undefined): string => profile ?? '';

export interface AlertState {
  enabled: boolean;
  publicKey: string | null;
  subscribed: boolean;
  settings: AlertSettings | null;
  muted: Array<{ id: string; name: string }>;
}

export async function mutedShows(userUUID: string, profile: string): Promise<Record<string, string>> {
  const held = await database.getPreferences(userUUID, profile, PREF_ID, '').catch(() => null);
  const muted = held?.muted;
  return muted && typeof muted === 'object' ? muted : {};
}

export async function alertState(userUUID: string, profile: string | null, endpoint: string | null): Promise<AlertState> {
  const column = profileColumn(profile);
  const enabled = alertsOn();
  const row: SubscriptionRow | null = enabled && endpoint ? await database.getPushSubscription(endpoint, userUUID, column) : null;
  const muted = await mutedShows(userUUID, column);
  return {
    enabled,
    publicKey: enabled ? await alertsPublicKey() : null,
    subscribed: Boolean(row),
    settings: row ? storedSettings(row) : null,
    muted: Object.entries(muted).map(([id, name]) => ({ id, name: String(name) })),
  };
}

/** Saves a device's alerts; `replaces` is the address the same browser held before its push service gave it a new one. */
export async function saveAlerts(userUUID: string, profile: string | null, device: AlertDevice, settings: any, where: AlertPage, replaces: string | null = null): Promise<AlertSettings> {
  const column = profileColumn(profile);
  const held: SubscriptionRow | null = await database.getPushSubscription(device.endpoint, userUUID, column);
  const previous: SubscriptionRow | null = !held && replaces && replaces !== device.endpoint ? await database.getPushSubscription(replaces, userUUID, column) : null;
  if (!held && !previous && (await database.countPushDevices(userUUID)) >= envInt('JELLYFIN_EPISODE_ALERTS_MAX_DEVICES', 10, 1)) {
    throw new AlertRefusal('This configuration has alerts on as many devices as the server allows. Turn them off on another device first.', 409);
  }
  const base = held ?? previous;
  const next = settingsOf(settings, base ? storedSettings(base) : undefined);
  await database.savePushSubscription({
    endpoint: device.endpoint,
    userUUID,
    profile: column,
    p256dh: device.keys.p256dh,
    auth: device.keys.auth,
    page: pageOf(userUUID, where),
    settings: JSON.stringify(next),
  });
  if (previous) await database.deletePushSubscription(previous.endpoint, userUUID, column);
  return next;
}

/** Stops alerts for one configuration's profile on a device; says how many others the device still follows. */
export async function removeAlerts(userUUID: string, profile: string | null, endpoint: string): Promise<number> {
  await database.deletePushSubscription(endpoint, userUUID, profileColumn(profile));
  return database.countPushEndpoint(endpoint);
}

export async function muteShow(userUUID: string, profile: string | null, seriesId: string, name: string, muted: boolean): Promise<void> {
  const column = profileColumn(profile);
  const held = (await database.getPreferences(userUUID, column, PREF_ID, '').catch(() => null)) || {};
  const shows: Record<string, string> = { ...(held.muted && typeof held.muted === 'object' ? held.muted : {}) };
  if (muted) {
    if (!(seriesId in shows) && Object.keys(shows).length >= MAX_MUTED) throw new AlertRefusal('Too many muted shows', 409);
    shows[seriesId] = name.slice(0, 200);
  } else {
    delete shows[seriesId];
  }
  await database.savePreferences(userUUID, column, PREF_ID, '', { ...held, muted: shows });
}

export interface Aired {
  id: string;
  seriesId: string | null;
  seriesName: string;
  name: string | null;
  season: number | null;
  number: number | null;
  at: number;
  dateOnly: boolean;
  played: boolean;
  still: string | null;
  thumb: string | null;
  backdrop: string | null;
}

interface Payload {
  title: string;
  body: string;
  icon?: string;
  image?: string;
  tag: string;
  url: string;
}

const PLACEHOLDER_NAME = /^(Episode \d+|TBA|TBD)$/i;

function codeOf(item: Aired): string {
  const season = item.season !== null ? `S${item.season}` : '';
  const number = item.number !== null ? `E${item.number}` : '';
  return `${season}${number}`;
}

function withProfile(url: string, profile: string): string {
  return `${url}?${new URLSearchParams({ profile: profile || 'main' })}`;
}

/** One alert for one episode, else one for the lot; a summary is tagged by its day so the next one alerts again. */
export function payloadOf(items: Aired[], page: string, profile: string, summaryDay: string | null): Payload {
  if (items.length === 1) {
    const [item] = items;
    const code = codeOf(item);
    const name = item.name && !PLACEHOLDER_NAME.test(item.name.trim()) ? item.name.trim() : null;
    return {
      title: item.seriesName,
      body: [code, name].filter(Boolean).join(' · ') || 'New episode',
      icon: item.thumb ?? item.still ?? undefined,
      image: item.still ?? item.backdrop ?? undefined,
      tag: `episode:${item.id}`,
      url: withProfile(item.seriesId ? `${page}/item/${encodeURIComponent(item.seriesId)}` : `${page}/calendar`, profile),
    };
  }
  const shown = items.slice(0, 3).map((item) => [item.seriesName, codeOf(item)].filter(Boolean).join(' '));
  const rest = items.length - shown.length;
  return {
    title: `${items.length} new episodes`,
    body: rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', '),
    icon: items[0].thumb ?? undefined,
    tag: summaryDay ? `episodes:summary:${summaryDay}` : `episodes:${items[0].id}`,
    url: withProfile(`${page}/calendar`, profile),
  };
}

function localClock(at: number, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
  return { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) % 24 };
}

export function inQuiet(hour: number, settings: AlertSettings): boolean {
  const { quietFrom: from, quietTo: to } = settings;
  if (from === null || to === null || from === to) return false;
  return from < to ? hour >= from && hour < to : hour >= from || hour < to;
}

const hashOf = (value: string): string => crypto.createHash('sha1').update(value).digest('hex');
const deviceKey = (row: SubscriptionRow): string => hashOf(`${row.endpoint}|${row.user_uuid}|${row.profile}`);

async function deliver(row: SubscriptionRow, payload: Payload): Promise<boolean> {
  const { publicKey, privateKey } = await vapidKeys();
  try {
    await webPush().sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify(payload),
      // High urgency: at normal, Android holds a push while the phone is idle, so an alert could come long after the air time.
      { vapidDetails: { subject: contact(), publicKey, privateKey }, TTL: envInt('JELLYFIN_EPISODE_ALERTS_TTL_HOURS', 12, 1) * 3600, urgency: 'high' },
    );
    return true;
  } catch (error: any) {
    const status = Number(error?.statusCode);
    if (status === 404 || status === 410) {
      await database.deletePushEndpoint(row.endpoint).catch(() => undefined);
      logger.info(`A device for ${row.user_uuid} is gone from its push service; its alerts are removed`);
      return false;
    }
    // A device that keeps failing is retried each check; its failure is logged once an hour.
    const first = await redis.set(`episode-alerts:failed:${deviceKey(row)}`, '1', 'EX', 3600, 'NX').catch(() => 'OK');
    if (first) logger.warn(`Push to a device for ${row.user_uuid} failed${status ? ` (${status})` : ''}: ${error?.message || error}`);
    return false;
  }
}

export async function sendTest(userUUID: string, profile: string | null, endpoint: string): Promise<boolean | null> {
  const row: SubscriptionRow | null = await database.getPushSubscription(endpoint, userUUID, profileColumn(profile));
  if (!row) return null;
  return deliver(row, {
    title: 'Episode alerts are on',
    body: 'New episodes of the shows you follow will show up here.',
    icon: '/pwa/icon-192.png',
    tag: 'episode-alerts:test',
    url: withProfile(`${row.page}/calendar`, row.profile),
  });
}

export interface Plan {
  to: number;
  items: Aired[];
}

const planKey = (userUUID: string, profile: string): string => `episode-alerts:plan:${hashOf(`${userUUID}|${profile}`)}`;

/** A profile the configuration no longer lists; a deleted configuration takes its alerts with it elsewhere. */
async function profileGone(userUUID: string, profile: string): Promise<boolean> {
  if (!profile) return false;
  const config = await database.getUserConfig(userUUID).catch(() => null);
  if (!config) return false;
  const { listProfiles } = require('./profiles');
  return !listProfiles(config, userUUID).some((entry: any) => entry.id === profile);
}

/**
 * What airs for a profile over the next hours, read from its calendar once and held, so a check
 * between reads costs a Redis get instead of a calendar build.
 */
export async function planFor(userUUID: string, profile: string, now: number): Promise<Plan | null> {
  const key = planKey(userUUID, profile);
  const held = await redis.get(key).catch(() => null);
  if (held) {
    try {
      const plan: Plan = JSON.parse(held);
      if (plan.to > now) return plan;
    } catch {
      /* rebuilt below */
    }
  }
  const planMs = envInt('JELLYFIN_EPISODE_ALERTS_PLAN_HOURS', 6, 1) * HOUR_MS;
  const lookback = envInt('JELLYFIN_EPISODE_ALERTS_LOOKBACK_HOURS', 36, 6) * HOUR_MS;
  const to = now + planMs;
  const { airingRows } = require('./dashboard');
  const rows = await airingRows(userUUID, profile || null, now - lookback, to + HOUR_MS);
  if (!rows) {
    if (await profileGone(userUUID, profile)) {
      await database.deletePushProfile(userUUID, profile);
      logger.info(`Alerts for a removed profile of ${userUUID} are removed`);
    }
    return null;
  }
  const items: Aired[] = [];
  for (const row of rows) {
    const at = Date.parse(row.premiereDate || '');
    if (!Number.isFinite(at)) continue;
    items.push({
      id: row.id, seriesId: row.seriesId, seriesName: row.seriesName, name: row.name, season: row.season, number: row.number,
      at, dateOnly: isDateOnly(at), played: row.played, still: row.still, thumb: row.thumb, backdrop: row.backdrop,
    });
  }
  items.sort((a, b) => a.at - b.at);
  // Spread the reads: each plan lasts between 80% and all of its hours.
  const lasts = Math.round(planMs * (0.8 + Math.random() * 0.2));
  const plan: Plan = { to: now + lasts, items };
  await redis.set(key, JSON.stringify(plan), 'PX', lasts).catch(() => undefined);
  return plan;
}

async function alertDevice(row: SubscriptionRow, aired: Aired[], now: number): Promise<void> {
  const settings = storedSettings(row);
  const key = `episode-alerts:sent:${deviceKey(row)}`;
  const sent = new Set<string>(await redis.smembers(key).catch(() => []));
  const fresh = aired.filter((item) => item.at > Number(row.created_at) && !sent.has(item.id));
  const clock = localClock(now, settings.timeZone);
  const quiet = inQuiet(clock.hour, settings);
  const keepSeconds = Math.ceil((envInt('JELLYFIN_EPISODE_ALERTS_LOOKBACK_HOURS', 36, 6) * HOUR_MS) / 1000) + 86400;
  const markSent = async (items: Aired[]) => {
    if (!items.length) return;
    await redis.multi().sadd(key, ...items.map((item) => item.id)).expire(key, keepSeconds).exec();
  };

  const timed = settings.mode === 'each' ? fresh.filter((item) => !item.dateOnly) : [];
  if (timed.length && !quiet) {
    const batches = timed.length >= GROUP_AT ? [timed] : timed.map((item) => [item]);
    for (const batch of batches) {
      if (await deliver(row, payloadOf(batch, row.page, row.profile, null))) await markSent(batch);
      else return;
    }
  }

  if (clock.hour < settings.digestHour || row.digest_day === clock.day) return;
  const summary = settings.mode === 'digest' ? fresh : fresh.filter((item) => item.dateOnly);
  if (summary.length && !(await deliver(row, payloadOf(summary, row.page, row.profile, clock.day)))) return;
  await markSent(summary);
  await database.setPushDigestDay(row.endpoint, row.user_uuid, row.profile, clock.day);
}

/** What aired for a profile within the lookback and is still unwatched, leaving out muted shows; null without a calendar. */
export async function airedFor(userUUID: string, profile: string, now: number): Promise<Aired[] | null> {
  const plan = await planFor(userUUID, profile, now);
  if (!plan) return null;
  const lookback = envInt('JELLYFIN_EPISODE_ALERTS_LOOKBACK_HOURS', 36, 6) * HOUR_MS;
  const muted = await mutedShows(userUUID, profile);
  return plan.items.filter((item) => item.at <= now && item.at > now - lookback && !item.played && !(item.seriesId && item.seriesId in muted));
}

let running = false;

export async function runEpisodeAlerts(now = Date.now()): Promise<{ profiles: number; devices: number }> {
  if (running || !alertsOn()) return { profiles: 0, devices: 0 };
  running = true;
  try {
    const rows: SubscriptionRow[] = await database.listPushSubscriptions();
    const groups = new Map<string, SubscriptionRow[]>();
    for (const row of rows) {
      const group = `${row.user_uuid}\u0000${row.profile}`;
      groups.set(group, [...(groups.get(group) ?? []), row]);
    }
    await mapWithConcurrency([...groups.values()], 2, async (devices) => {
      const { user_uuid: userUUID, profile } = devices[0];
      try {
        const aired = await airedFor(userUUID, profile, now);
        if (!aired) return;
        // Runs with nothing aired too, so a due summary records its day.
        for (const device of devices) await alertDevice(device, aired, now);
      } catch (error: any) {
        logger.warn(`Episode alerts for ${userUUID} failed: ${error?.message || error}`);
      }
    });
    return { profiles: groups.size, devices: rows.length };
  } finally {
    running = false;
  }
}

export function startEpisodeAlerts(): void {
  const minutes = envInt('JELLYFIN_EPISODE_ALERTS_INTERVAL_MINUTES', 10, 5);
  const tick = async () => {
    if (!alertsOn()) return;
    // One instance sends per interval when several share the database.
    const claimed = await redis.set(TICK_LOCK, '1', 'EX', Math.max(60, minutes * 60 - 30), 'NX').catch(() => null);
    if (!claimed) return;
    await runEpisodeAlerts().catch((error) => logger.warn(`Episode alerts failed: ${error?.message || error}`));
    await require('../notifications/episodes').runEpisodeLinks().catch((error: any) => logger.warn(`Episode links failed: ${error?.message || error}`));
  };
  setTimeout(() => {
    void tick();
    setInterval(() => void tick(), minutes * 60 * 1000).unref?.();
  }, START_DELAY_MS).unref?.();
}
