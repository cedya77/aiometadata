// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import { parseStremioId } from '../jellyfin/idsCodec';
import type { NotificationEpisode, NotificationEvent, NotificationIds, NotificationMessage } from './types';

const ID_PATTERNS: Array<[keyof NotificationIds, RegExp]> = [
  ['imdb', /^(tt\d{5,})(?::|$)/],
  ['tmdb', /^tmdb:(\d+)(?::|$)/],
  ['tvdb', /^tvdb:(\d+)(?::|$)/],
  ['kitsu', /^kitsu:(\d+)(?::|$)/],
  ['mal', /^mal:(\d+)(?::|$)/],
  ['anilist', /^anilist:(\d+)(?::|$)/],
];

/** The title's ids in each provider, read from every spelling of the play; the first of each wins. */
export function idsFrom(spellings: string[]): NotificationIds {
  const ids: NotificationIds = {};
  for (const spelling of spellings) {
    for (const [provider, pattern] of ID_PATTERNS) {
      const found = pattern.exec(spelling);
      if (found && !ids[provider]) ids[provider] = found[1];
    }
  }
  return ids;
}

// Image hosts whose links are the picture itself, with nothing of the user's in them.
const PLAIN_IMAGE = /https?:\/\/(?:image\.tmdb\.org|artworks\.thetvdb\.com|assets\.fanart\.tv|media\.kitsu\.(?:io|app)|cdn\.myanimelist\.net|s4\.anilist\.co|m\.media-amazon\.com|images\.metahub\.space|episodes\.metahub\.space)\/[^\s?&#"']+?\.(?:jpe?g|png|webp)/i;
const MAX_IMAGE_URL = 1000;

/**
 * An image fit to hand to someone else: the plain picture a poster service or this server's cache
 * wraps, never the wrapper, whose address can hold the user's keys and runs past what Discord takes.
 */
export function plainImage(url: string | null | undefined): string | null {
  if (typeof url !== 'string' || !url) return null;
  let text = url;
  for (let depth = 0; depth < 4; depth++) {
    const found = PLAIN_IMAGE.exec(text);
    if (found) return found[0];
    try {
      const decoded = decodeURIComponent(text);
      if (decoded === text) break;
      text = decoded;
    } catch {
      break;
    }
  }
  return /^https:\/\//.test(url) && url.length <= MAX_IMAGE_URL && !/[?&](?:access_key|api_key|apikey|key|token)=/i.test(url) ? url : null;
}

export function messageId(parts: Array<string | number | null>): string {
  return createHash('sha256').update(parts.join('|')).digest('base64url').slice(0, 22);
}

export interface Played {
  videoId: string;
  type: 'movie' | 'series';
  runtimeMs: number | null;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

const OTHER_SPELLINGS = /^(tt\d|tmdb:|tvdb:)/;

/**
 * The dashboard's description of a play, asked again once when its meta was not ready the first time,
 * then under the title's other ids, so a play whose own provider is down still has a name.
 */
async function described(userUUID: string, videoId: string): Promise<any> {
  const { describe } = require('../jellyfin/dashboard');
  const first = await describe(userUUID, videoId);
  if (first.title !== videoId) return first;
  await wait(3000);
  const again = await describe(userUUID, videoId);
  if (again.title !== videoId) return again;
  const others = (again.keys ?? []).filter((key: string) => key !== videoId && OTHER_SPELLINGS.test(key)).slice(0, 3);
  for (const other of others) {
    const named = await describe(userUUID, other).catch(() => null);
    if (named && named.title !== other) return { ...named, keys: [...new Set([...(again.keys ?? []), ...(named.keys ?? [])])] };
  }
  return again;
}

const GENRE_WAIT_MS = 3000;

/**
 * The title's genres and whether it is anime. A show's come from the episode index its play already
 * loaded; a film's, or a show's index stored before genres were kept, from its meta, which is slow or
 * missing at worst and then lists none.
 */
async function genresOf(userUUID: string, type: 'movie' | 'series', metaId: string, videoId: string): Promise<{ genres: string[]; anime: boolean }> {
  let anime = false;
  try {
    anime = require('../jellyfin/canonicalIds').isAnimeTitle(videoId, type);
  } catch {
    // no mapping to tell
  }
  let listed: unknown[] | null = null;
  if (type === 'series') {
    const index = await require('../jellyfin/episodeIndex').seriesIndex(userUUID, metaId, { held: true }).catch(() => null);
    if (Array.isArray(index?.genres)) listed = index.genres;
  }
  if (!listed) {
    const { fetchMeta } = require('../jellyfin/items');
    const meta = await Promise.race([fetchMeta(userUUID, type, metaId).catch(() => null), wait(GENRE_WAIT_MS).then(() => null)]);
    listed = Array.isArray(meta?.genres) ? meta.genres : [];
  }
  const genres = [...new Set(listed.map((genre) => String(genre).trim()).filter(Boolean))].slice(0, 10);
  return { genres, anime: anime || genres.some((genre) => /^anime$/i.test(genre)) };
}

/** One message for a play or a mark of one or more videos of the same title. */
export async function messageFor(input: {
  userUUID: string;
  event: NotificationEvent;
  person: { key: string; name: string };
  played: Played[];
  positionMs?: number | null;
  app?: { name: string; device: string | null } | null;
  at?: number;
}): Promise<NotificationMessage | null> {
  const [first] = input.played;
  if (!first) return null;
  const at = input.at ?? Date.now();
  const named = await described(input.userUUID, first.videoId);
  const episodes: NotificationEpisode[] = [];
  if (first.type === 'series') {
    for (const play of input.played.slice(0, 200)) {
      const parsed = parseStremioId(play.videoId);
      const one = play === first ? named : input.played.length <= 50 ? await described(input.userUUID, play.videoId).catch(() => null) : null;
      episodes.push({
        season: one?.season ?? parsed?.season ?? null,
        number: one?.number ?? parsed?.episode ?? null,
        name: one?.episodeTitle ?? null,
        videoId: play.videoId,
      });
    }
  }
  const parsed = parseStremioId(first.videoId);
  const titleId = named.seriesId ?? parsed?.base ?? first.videoId;
  const kind = await genresOf(input.userUUID, first.type, parsed?.base ?? titleId, first.videoId);
  const runtimeMs = first.runtimeMs || named.runtimeMs || null;
  const positionMs = input.positionMs ?? null;
  return {
    id: messageId([input.event, input.userUUID, input.person.key, ...input.played.map((play) => play.videoId), Math.floor(at / 60000)]),
    event: input.event,
    at,
    person: input.person,
    title: {
      type: first.type,
      name: named.title !== first.videoId ? named.title : parsed?.base ?? first.videoId,
      year: named.year ?? null,
      id: titleId,
      ids: idsFrom([...(named.keys ?? []), first.videoId]),
      poster: plainImage(named.posterUrl),
      backdrop: plainImage(named.backdropUrl),
      genres: kind.genres,
      anime: kind.anime,
    },
    episodes,
    position: positionMs !== null
      ? { ms: positionMs, runtimeMs, percent: runtimeMs ? Math.min(100, Math.round((positionMs / runtimeMs) * 100)) : null }
      : null,
    app: input.app ?? null,
  };
}
