// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { mapWithConcurrency } from '../concurrency';
import { envInt } from '../envNumber';
import type { WatchedRow } from './history';

const logger = consola.withTag('Recommendations');

/** Trackers whose stored history names no titles, only ids. */
export const ID_ONLY_TRACKERS = ['publicmetadb', 'anilist', 'mal'] as const;
export type IdOnlyTracker = (typeof ID_ONLY_TRACKERS)[number];

type Stored = Array<{ key: string; data: any }>;

/** What this server holds of an account's history, brought up to date first where the tracker answers. */
export async function trackerVersion(service: IdOnlyTracker, credential: string, config: any): Promise<number> {
  const { syncMirror, mirrorVersion }: any = require('../../lib/jellyfin/trackerMirror');
  return syncMirror(service, credential, config).catch((error: any) => {
    logger.debug(`${service} history could not be refreshed: ${error?.message || error}`);
    return mirrorVersion(service, credential);
  });
}

function fromPublicMetaDb(stored: Stored): WatchedRow[] {
  const rows = new Map<string, { row: WatchedRow; episodes: Set<string> }>();
  const rowOf = (tmdbId: number, tmdbType: 'movie' | 'tv') => {
    const key = `publicmetadb:${tmdbType}:${tmdbId}`;
    const held = rows.get(key) ?? { row: { key, tmdbId, tmdbType, title: '', kind: tmdbType === 'movie' ? 'movie' : 'series', status: 'completed', source: 'publicmetadb' }, episodes: new Set<string>() };
    rows.set(key, held);
    return held;
  };
  for (const { key, data } of stored) {
    if (!key.startsWith('play:') || !(Number(data?.tmdb_id) > 0)) continue;
    const { row, episodes } = rowOf(Number(data.tmdb_id), data.media_type === 'movie' ? 'movie' : 'tv');
    if (row.tmdbType === 'tv') episodes.add(`${data.season}:${data.episode}`);
    const at = Date.parse(data.watched_at ?? '');
    if (at && at > (Date.parse(row.watchedAt ?? '') || 0)) row.watchedAt = new Date(at).toISOString();
  }
  const dropped = stored.find(({ key }) => key === 'dropped')?.data?.items;
  for (const item of Array.isArray(dropped) ? dropped : []) {
    if (Number(item?.tmdb_id) > 0) rowOf(Number(item.tmdb_id), item.media_type === 'movie' ? 'movie' : 'tv').row.status = 'dropped';
  }
  return [...rows.values()].map(({ row, episodes }) => (episodes.size ? { ...row, watchedEpisodes: episodes.size } : row));
}

const LIST_STATUS: Record<string, string> = { planning: 'plantowatch', paused: 'hold' };
/** One show is several entries on an anime list; the first of these any of them has speaks for the show. */
const TELLING = ['watching', 'completed', 'hold', 'dropped', 'plantowatch'];

function fromAnimeList(service: 'anilist' | 'mal', stored: Stored): WatchedRow[] {
  const { mappedIds }: any = require('./localHistory');
  const rows = new Map<string, WatchedRow>();
  for (const { key: storedKey, data } of stored) {
    if (!storedKey.startsWith('entry:')) continue;
    const idType = data?.mal ? 'mal' : 'anilist';
    const base = `${idType}:${data?.[idType]}`;
    const { imdb, tmdb } = mappedIds({ base, idType }, !data.movie);
    const key = imdb || (tmdb ? `${service}:${data.movie ? 'movie' : 'tv'}:${tmdb}` : base);
    const status = LIST_STATUS[data.status] ?? data.status;
    const held = rows.get(key);
    const watchedAt = status !== 'plantowatch' && data.updatedAt ? new Date(data.updatedAt).toISOString() : undefined;
    const sum = (a?: number, b?: number) => (a || b ? (a || 0) + (b || 0) : undefined);
    rows.set(key, {
      key,
      imdbId: imdb,
      tmdbId: tmdb ? Number(tmdb) : undefined,
      tmdbType: tmdb ? (data.movie ? 'movie' : 'tv') : undefined,
      title: '',
      kind: 'anime',
      rating: Math.max(held?.rating ?? 0, data.score ?? 0) || undefined,
      watchedAt: [held?.watchedAt, watchedAt].filter((at): at is string => !!at).sort().pop(),
      watchedEpisodes: sum(held?.watchedEpisodes, data.movie ? undefined : data.progress),
      totalEpisodes: sum(held?.totalEpisodes, data.movie ? undefined : data.episodes),
      status: TELLING.find((one) => one === status || one === held?.status) ?? status,
      source: service,
    });
  }
  return [...rows.values()];
}

async function nameOf(row: WatchedRow, config: any, userUUID: string): Promise<{ title: string; year?: number } | null> {
  const type = row.tmdbType === 'movie' ? 'movie' : 'series';
  const { cachedMeta }: any = require('./localHistory');
  for (const id of [row.imdbId, row.tmdbId ? `tmdb:${row.tmdbId}` : '']) {
    const meta = id ? await cachedMeta(config, userUUID, type, id).catch(() => null) : null;
    if (meta?.name) return { title: meta.name, year: Number(String(meta.year ?? meta.releaseInfo ?? '').slice(0, 4)) || undefined };
  }
  if (!row.tmdbId) return null;
  const { movieInfo, tvInfo }: any = require('../../lib/getTmdb');
  const found = await (row.tmdbType === 'movie' ? movieInfo : tvInfo)({ id: row.tmdbId }, config).catch(() => null);
  const title = found?.title || found?.name;
  return title ? { title, year: Number(String(found.release_date || found.first_air_date || '').slice(0, 4)) || undefined } : null;
}

/** Without `named` the rows carry ids alone, which is enough to tell what has been seen. */
export async function collectTrackerRows(service: IdOnlyTracker, credential: string, config: any, userUUID: string, named: boolean): Promise<WatchedRow[]> {
  const { mirrorRows }: any = require('../../lib/jellyfin/trackerMirror');
  const stored: Stored = await mirrorRows(service, credential);
  const rows = service === 'publicmetadb' ? fromPublicMetaDb(stored) : fromAnimeList(service, stored);
  if (!named) return rows;
  const newest = rows.sort((a, b) => String(b.watchedAt ?? '').localeCompare(String(a.watchedAt ?? ''))).slice(0, envInt('RECOMMENDATION_LOCAL_HISTORY_MAX', 500, 1));
  const told = await mapWithConcurrency(newest, envInt('RECOMMENDATION_ENRICH_CONCURRENCY', 6, 1), async (row) => {
    const name = await nameOf(row, config, userUUID);
    return name?.title ? { ...row, ...name } : null;
  });
  return told.filter((row): row is NonNullable<typeof row> => !!row);
}
