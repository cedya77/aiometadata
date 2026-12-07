// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { mapWithConcurrency } from '../../utils/concurrency';
import { deliver } from './deliver';
import { NOTIFICATION_FORMATS } from './formats';
import { linkProblem, linksOf, notificationLinksOffered } from './links';
import { messageFor } from './message';
import type { NotificationLink } from './types';

const logger = consola.withTag('Notifications');
const PREF_ID = 'notification-episodes';
const HOUR_MS = 60 * 60 * 1000;

const sendsEpisodes = (link: NotificationLink): boolean =>
  link.enabled && linkProblem(link) === null && NOTIFICATION_FORMATS[link.kind].events(link).includes('episode');

/**
 * Keeps the list of configurations with a link for new episodes, so the alert run reads only those
 * instead of every configuration. Called whenever a configuration is saved.
 */
export async function rememberEpisodeLinks(userUUID: string, config: any): Promise<void> {
  const database: any = require('../database');
  const wanted = linksOf(config).some(sendsEpisodes);
  const held = await database.getPreferences(userUUID, '', PREF_ID, '').catch(() => null);
  if (wanted && !held) await database.savePreferences(userUUID, '', PREF_ID, '', { since: Date.now() });
  else if (!wanted && held) await database.deletePreferences(userUUID, '', PREF_ID, '');
}

const sentKey = (userUUID: string, linkId: string, profile: string): string =>
  `notify:episodes:${createHash('sha256').update(`${userUUID}|${linkId}|${profile}`).digest('base64url').slice(0, 22)}`;

async function runFor(userUUID: string, now: number): Promise<void> {
  const database: any = require('../database');
  const redis: any = require('../redisClient');
  let config: any = null;
  try {
    config = await require('../configApi').loadSharedConfig(userUUID);
  } catch (error: any) {
    if (error?.code === 'CONFIG_NOT_FOUND') await database.deletePreferences(userUUID, '', PREF_ID, '').catch(() => undefined);
    return;
  }
  const links = linksOf(config).filter(sendsEpisodes);
  if (!links.length) {
    await database.deletePreferences(userUUID, '', PREF_ID, '').catch(() => undefined);
    return;
  }

  const { listProfiles } = require('../jellyfin/profiles');
  const { airedFor } = require('../jellyfin/episodeAlerts');
  const { decodeJellyfinId } = require('../jellyfin/ids');
  const { stremioIdFor } = require('../jellyfin/idsCodec');
  const profiles: Array<{ id: string | null; name: string }> = listProfiles(config, userUUID);
  const keepSeconds = Math.ceil((envInt('JELLYFIN_EPISODE_ALERTS_LOOKBACK_HOURS', 36, 6) * HOUR_MS) / 1000) + 86400;

  for (const profile of profiles) {
    const key = profile.id ?? 'main';
    const mine = links.filter((link) => link.people.length === 0 || link.people.includes(key));
    if (!mine.length) continue;
    const aired = await airedFor(userUUID, profile.id ?? '', now);
    if (!aired?.length) continue;

    for (const link of mine) {
      const sentAt = sentKey(userUUID, link.id, profile.id ?? '');
      const sent = new Set<string>(await redis.smembers(sentAt).catch(() => []));
      const fresh = aired.filter((item: any) => item.at > link.createdAt && !sent.has(item.id));
      if (!fresh.length) continue;
      // Marked first: the delivery retries on its own, and a slow receiver must not get the same episode twice.
      await redis.multi().sadd(sentAt, ...fresh.map((item: any) => item.id)).expire(sentAt, keepSeconds).exec();

      const byShow = new Map<string, any[]>();
      for (const item of fresh) byShow.set(item.seriesId ?? item.seriesName, [...(byShow.get(item.seriesId ?? item.seriesName) ?? []), item]);
      for (const items of byShow.values()) {
        const played = (await Promise.all(items.map(async (item: any) => {
          const descriptor = await decodeJellyfinId(item.id).catch(() => null);
          const videoId = descriptor ? stremioIdFor(descriptor) : null;
          return videoId ? { videoId, type: 'series' as const, runtimeMs: null, at: item.at } : null;
        }))).filter((entry): entry is { videoId: string; type: 'series'; runtimeMs: null; at: number } => entry !== null);
        if (!played.length) continue;
        const message = await messageFor({
          userUUID,
          event: 'episode',
          person: { key, name: profile.name },
          played,
          at: Math.max(...played.map((entry) => entry.at)),
        });
        if (message) deliver(userUUID, link, message);
      }
    }
  }
}

let running = false;

/** Sends what aired to every link for new episodes; runs with the episode alerts, under their lock. */
export async function runEpisodeLinks(now = Date.now()): Promise<number> {
  if (running || !notificationLinksOffered()) return 0;
  running = true;
  try {
    const database: any = require('../database');
    const owners: string[] = await database.listPreferenceOwners(PREF_ID);
    await mapWithConcurrency(owners, 2, (userUUID: string) =>
      runFor(userUUID, now).catch((error: any) => logger.warn(`Episode links for ${userUUID} failed: ${error?.message || error}`)));
    return owners.length;
  } finally {
    running = false;
  }
}
