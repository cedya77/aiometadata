// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { timingSafeEqual } from 'crypto';
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import { scrobblesMediaServer } from '../watchTracking';
import { mediaServerWebhooksOffered, readServerEvent } from './index';
import { resolveItem } from './resolve';
import { noteDelivered, noteUnmatched, noteUnresolved } from './status';
import type { ServerEvent } from './types';

const logger = consola.withTag('MediaServer');

export const WEBHOOK_KEY = /^[A-Za-z0-9_-]{32,128}$/;

export interface IntakeResult {
  status: number;
  error?: string;
}

/** Where each play stands, for turning a server's progress reports into a pause or a resume once. */
const plays = new LRUCache<string, { paused: boolean; scrobbled: boolean }>({
  max: envInt('PLAYBACK_DEDUPE_MAX', 10000, 1),
  ttl: envInt('PLAYBACK_DEDUPE_TTL', 6 * 60 * 60, 60) * 1000,
});

function keyMatches(expected: unknown, given: string): boolean {
  if (typeof expected !== 'string' || !WEBHOOK_KEY.test(expected) || !WEBHOOK_KEY.test(given)) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * A webhook delivery: checked and answered at once, then worked through in the order the
 * server sent it, so a play's start, pauses and stop reach the trackers in sequence.
 */
export async function receiveWebhook(userUUID: string, key: string, payload: unknown): Promise<IntakeResult> {
  if (!mediaServerWebhooksOffered()) return { status: 404, error: 'Media server webhooks are not offered here' };

  let config: any = null;
  try {
    config = await require('../configApi').loadSharedConfig(userUUID);
  } catch {
    config = null;
  }
  if (!config || !keyMatches(config.mediaServerWebhookKey, key)) return { status: 401, error: 'Unknown webhook link' };
  if (!scrobblesMediaServer(config)) return { status: 404, error: 'Media server reporting is off' };

  const read = readServerEvent(payload);
  if (!read) return { status: 400, error: 'Not a Plex, Jellyfin or Emby webhook' };
  const event = read.event;
  if (!event) return { status: 204 };

  const { viewerByName } = require('../jellyfin/profiles');
  const profile = event.user ? viewerByName(config, userUUID, event.user) : undefined;
  if (!profile) {
    logger.debug(`${read.server.label} play by "${event.user ?? ''}" matches nobody in ${userUUID}`);
    noteUnmatched(userUUID, event.server, event.user);
    return { status: 204 };
  }

  const { runInOrder } = require('../stremioEvents');
  runInOrder(`${userUUID}|media-server|${event.server}|${event.item.key}`, () => deliver(userUUID, config, profile, event))
    .catch((error: any) => logger.error(`${read.server.label} ${event.kind} for ${userUUID} failed: ${error?.message || error}`));
  return { status: 204 };
}

type WatchStateEvent = 'start' | 'pause' | 'stop' | 'played' | 'unplayed';

/** The watch-state event a server's report amounts to, or null for one that changes nothing. */
function stepOf(slot: string, event: ServerEvent): { event: WatchStateEvent; scrobbled: boolean } | null {
  const held = plays.get(slot);
  const scrobbled = held?.scrobbled ?? false;
  switch (event.kind) {
    case 'start':
      plays.set(slot, { paused: false, scrobbled: false });
      return { event: 'start', scrobbled: false };
    case 'resume':
      if (held && !held.paused) return null;
      plays.set(slot, { paused: false, scrobbled });
      return { event: 'start', scrobbled };
    case 'pause':
      if (held?.paused) return null;
      plays.set(slot, { paused: true, scrobbled });
      return { event: 'pause', scrobbled };
    case 'progress':
      if (event.paused === true && !held?.paused) {
        plays.set(slot, { paused: true, scrobbled });
        return { event: 'pause', scrobbled };
      }
      if (event.paused === false && (!held || held.paused)) {
        plays.set(slot, { paused: false, scrobbled });
        return { event: 'start', scrobbled };
      }
      return null;
    case 'scrobble':
      plays.set(slot, { paused: held?.paused ?? false, scrobbled: true });
      return null;
    case 'stop':
      plays.delete(slot);
      return { event: 'stop', scrobbled };
    case 'played':
    case 'unplayed':
      return { event: event.kind, scrobbled };
    default:
      return null;
  }
}

async function deliver(userUUID: string, config: any, profile: { id: string | null }, event: ServerEvent): Promise<void> {
  noteDelivered(userUUID, event.server);
  const step = stepOf(`${userUUID}|${profile.id ?? ''}|${event.server}|${event.item.key}|${event.player.deviceId ?? ''}`, event);
  if (!step) return;

  const { scopeConfigToProfile } = require('../jellyfin/profiles');
  const viewer = profile.id ? scopeConfigToProfile(config, userUUID, profile.id) : config;
  const play = await resolveItem(event.item, viewer);
  if (!play) {
    const title = event.item.type === 'episode'
      ? `${event.item.showTitle ?? 'Unknown show'} S${event.item.season ?? '?'}E${event.item.episode ?? '?'}`
      : event.item.title ?? 'Unknown film';
    logger.info(`No title found for ${event.server} ${event.item.type} "${title}" (${JSON.stringify(event.item.ids)})`);
    noteUnresolved(userUUID, event.server, title);
    return;
  }

  const body = {
    // A delivery repeated within the minute carries the same key and is dropped; a later viewing is not.
    id: `${event.server}:${event.item.key}:${event.kind}:${event.positionMs ?? ''}:${event.player.deviceId ?? ''}:${Math.floor(Date.now() / 60000)}`,
    event: step.event,
    videoId: play.videoId,
    metaId: play.metaId,
    ...(event.positionMs !== null ? { positionMs: event.positionMs } : {}),
    ...(event.durationMs !== null ? { durationMs: event.durationMs } : {}),
    ...(step.event === 'stop' ? { played: await finished(userUUID, profile.id, viewer, event, step.scrobbled) } : {}),
  };

  const { acceptPushedEvent } = require('../jellyfin/pushedPlays');
  const deviceId = `media-server-${event.server}-${(event.player.deviceId ?? 'server').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60)}`;
  await acceptPushedEvent({
    userUUID,
    viewer,
    profileId: profile.id,
    type: play.type,
    id: play.videoId,
    body,
    client: {
      name: event.player.app ?? 'Media Server',
      deviceId,
      ...(event.player.device ? { device: event.player.device } : {}),
      ...(event.player.version ? { version: event.player.version } : {}),
    },
    source: 'mediaServer',
  });
}

/** The server's own verdict counts, and so does this person's Watched after point. */
async function finished(userUUID: string, profileId: string | null, viewer: any, event: ServerEvent, scrobbled: boolean): Promise<boolean> {
  if (event.completed === true || scrobbled) return true;
  if (event.positionMs === null || !event.durationMs) return false;
  const { playedThresholdFor } = require('../jellyfin/playstate');
  return (event.positionMs / event.durationMs) * 100 >= (await playedThresholdFor(userUUID, profileId, viewer));
}
