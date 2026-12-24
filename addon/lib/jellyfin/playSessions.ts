// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { randomUUID } from 'crypto';
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import redis from '../redisClient';
import { profileExists } from './context';
import { decodeJellyfinId, normaliseJellyfinId } from './ids';
import { hashOf, signInExists } from './tokens';

const logger = consola.withTag('JellyfinAuth');

interface PlaySession {
  userUUID: string;
  profileId: string | null;
  tokenHash: string;
  itemId: string;
  sourceIds: string[];
}

export const VIDEO_PATHS = [
  '/Videos/:itemId/stream',
  '/Videos/:itemId/stream.:ext',
  '/Videos/:itemId/stream/:filename',
  '/Videos/:itemId/original',
  '/Videos/:itemId/original.:ext',
  '/Items/:itemId/Download',
];

export const SUBTITLE_PATHS = [
  '/Videos/:itemId/:mediaSourceId/Subtitles/:index/Stream.:format',
  '/Videos/:itemId/:mediaSourceId/Subtitles/:index/:start/Stream.:format',
];

export const PLAYBACK_PATHS = [
  ...VIDEO_PATHS,
  ...SUBTITLE_PATHS,
  '/Items/:itemId/File',
  '/Audio/:itemId/stream',
  '/Audio/:itemId/stream.:ext',
  '/Audio/:itemId/universal',
  '/Audio/:itemId/universal.:ext',
];

const ttlSeconds = (): number => envInt('JELLYFIN_ISSUED_SOURCE_TTL', 12 * 60 * 60, 60);

const sessions = new LRUCache<string, PlaySession>({
  max: envInt('JELLYFIN_ISSUED_SOURCE_MAX', 5000, 1),
  ttl: ttlSeconds() * 1000,
});

export function issuePlaySession(req: any, itemId: string, sources: any[] = []): string {
  const id = randomUUID();
  const { authenticated, userUUID, profileId, token } = req.jellyfin ?? {};
  if (!authenticated) return id;
  const session: PlaySession = {
    userUUID,
    profileId,
    tokenHash: hashOf(token),
    itemId: normaliseJellyfinId(itemId),
    sourceIds: sources.map((source) => normaliseJellyfinId(source.Id)),
  };
  const key = normaliseJellyfinId(id);
  sessions.set(key, session);
  if (redis) redis.set(`jf:play:${key}`, JSON.stringify(session), 'EX', ttlSeconds()).catch(() => undefined);
  return id;
}

async function recallPlaySession(id: string): Promise<PlaySession | null> {
  const key = normaliseJellyfinId(id);
  if (!/^[0-9a-f]{32}$/.test(key)) return null;
  const local = sessions.get(key);
  if (local || !redis) return local ?? null;
  const stored = await redis.get(`jf:play:${key}`);
  return stored ? JSON.parse(stored) : null;
}

// Empty when none is named; one named twice joins into an id no session has.
export function playSessionAsked(query: any): string {
  return Object.entries(query ?? {})
    .filter(([name]) => name.toLowerCase() === 'playsessionid')
    .map(([, value]) => (typeof value === 'string' ? value : 'invalid'))
    .join(',');
}

async function opens(session: PlaySession, userUUID: string, rawId: string): Promise<boolean> {
  if (session.userUUID !== userUUID) return false;
  const descriptor = await decodeJellyfinId(rawId);
  if (session.itemId !== normaliseJellyfinId(descriptor?.k === 'marker' ? descriptor.i : rawId)) return false;
  if (!(await signInExists(session.tokenHash))) return false;
  return !session.profileId || profileExists(userUUID, session.profileId);
}

export async function admitPlaySession(req: any, _res: any, next: any): Promise<void> {
  const asked = playSessionAsked(req.query);
  if (asked && !req.jellyfin.token) {
    try {
      const session = await recallPlaySession(asked);
      if (session && (await opens(session, req.jellyfin.userUUID, String(req.params.itemId)))) {
        req.jellyfin.playSession = session;
        req.jellyfin.profileId = session.profileId;
      }
    } catch (error: any) {
      logger.warn(`Play session check failed: ${error.message}`);
      req.jellyfin.authUnavailable = true;
    }
  }
  next();
}
