// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { PlaybackOutcome } from '../playbackHandler';
import { PLAY_SOURCES, type PlaySourceId } from '../playSources';
import { descriptorForVideo, runInOrder, titleType } from '../stremioEvents';
import { clientRequest } from './context';
import { encodeJellyfinId } from './ids';
import { parseStremioId, type Descriptor } from './idsCodec';
import { recordClientMark, recordClientPlay, recordUserData } from './playstate';
import { runAsAccountOwner, runInViewerScope } from './viewer';

export interface PushClient { name: string; deviceId: string; version?: string; device?: string }

// A library's or a browser's agent names no app, so the session keeps the generic name.
const UNNAMED = /^(mozilla|node|node-fetch|undici|axios|got|ky|curl|wget|python.*|aiohttp|httpx|okhttp|go-http-client|java|deno|bun|dart|postmanruntime)$/i;

/** The app the sender names in its User-Agent, for showing its plays as its own. */
export function senderClient(userAgent: unknown): PushClient {
  const fallback = PLAY_SOURCES.watchState.client as { name: string; deviceId: string };
  const named = typeof userAgent === 'string' ? /^([A-Za-z][\w.-]{0,39})(?:\/([\w.+-]{1,32}))?(?:\s|$)/.exec(userAgent.trim()) : null;
  if (!named || UNNAMED.test(named[1])) return fallback;
  return { name: named[1], deviceId: `${fallback.deviceId}-${named[1].toLowerCase()}`, ...(named[2] ? { version: named[2] } : {}) };
}

const position = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null);

/** A stop its sender calls unfinished that ended in the end credits, as watched for someone who counts them. */
export async function withCreditsVerdict(userUUID: string, config: any, type: string, id: string, body: any): Promise<any> {
  if (body?.event !== 'stop' || body.played === true || config?.jellyfinCreditsWatched !== true) return body;
  if (type !== 'movie' && type !== 'series') return body;
  const descriptor = descriptorForVideo(type, typeof body.videoId === 'string' && body.videoId ? body.videoId : id);
  const positionMs = position(body.positionMs);
  if (!descriptor || positionMs === null) return body;
  const { inEndCredits } = require('./segments');
  return (await inEndCredits(userUUID, config, descriptor, encodeJellyfinId(descriptor), positionMs, position(body.durationMs))) ? { ...body, played: true } : body;
}

/**
 * A play or mark from outside, sent to the trackers and kept in this server's history. The viewer is the
 * configuration scoped to the person it is for.
 */
export async function acceptPushedEvent(event: {
  userUUID: string;
  viewer: any;
  profileId: string | null;
  type: string;
  id: string;
  body: any;
  client: PushClient;
  source: PlaySourceId;
}): Promise<PlaybackOutcome> {
  const { userUUID, viewer, type, id } = event;
  const { handlePlaybackReport, viewerScope } = require('../playbackHandler');
  const { accountOwner } = require('../accounts');
  const body = await runAsAccountOwner(accountOwner(viewer), () => withCreditsVerdict(userUUID, viewer, type, id, event.body));
  const outcome: PlaybackOutcome = await runAsAccountOwner(accountOwner(viewer), () => handlePlaybackReport(type, id, body, viewer, userUUID));
  if (outcome.accepted) {
    recordPushedEvent(userUUID, event.profileId, viewerScope(userUUID, viewer), event.client, event.source, type, id, body)
      .catch((error) => require('consola').error(`[Playback] Recording ${type}/${id} here failed: ${error.message}`));
  }
  return outcome;
}

function recordPushedEvent(userUUID: string, profileId: string | null, scope: string, client: PushClient, source: PlaySourceId, type: string, id: string, body: any): Promise<void> {
  if (type !== 'movie' && type !== 'series') return Promise.resolve();
  const videoId = typeof body?.videoId === 'string' && body.videoId ? body.videoId : id;
  const req = clientRequest(userUUID, profileId, client);
  return runInOrder(`${scope}|push|${videoId}`, () => runInViewerScope(false, () => record(req, source, type, id, videoId, body)));
}

async function record(req: any, source: PlaySourceId, type: 'movie' | 'series', id: string, videoId: string, body: any): Promise<void> {
  const event = String(body?.event || '');

  if (event === 'start' || event === 'pause' || event === 'stop') {
    const descriptor = descriptorForVideo(type, videoId);
    const positionMs = position(body?.positionMs);
    if (!descriptor || (positionMs === null && event !== 'start')) return;
    await recordClientPlay(req, { action: event, descriptor, positionMs: positionMs ?? 0, durationMs: position(body?.durationMs) ?? 0 }, source);
    return;
  }

  if (event === 'played' || event === 'unplayed') {
    const listed: string[] = Array.isArray(body?.videos)
      ? body.videos.map((video: any) => video?.videoId).filter((video: unknown): video is string => typeof video === 'string' && video.length > 0)
      : [videoId];
    const videos = listed.map((video) => descriptorForVideo(type, video)).filter((d): d is Descriptor => d !== null);
    if (!videos.length) return;
    const metaId = typeof body?.metaId === 'string' && body.metaId ? body.metaId : type === 'movie' ? id : parseStremioId(id)?.base ?? id;
    await recordClientMark(req, {
      played: event === 'played',
      title: { k: type, t: titleType(metaId, type), i: metaId },
      videos,
      ...(videos.length > 1 ? { scope: 'season' as const } : {}),
    }, source);
    return;
  }

  if (event === 'dismissed') {
    const descriptor = descriptorForVideo(type, videoId);
    if (descriptor) await recordUserData(req, { ItemId: encodeJellyfinId(descriptor), PlaybackPositionTicks: 0 }, source);
  }
}
