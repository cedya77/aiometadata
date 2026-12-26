// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import { mapWithConcurrency } from '../../utils/concurrency';
import { seriesIndex, warmSeriesIndex, type SeriesIndex } from './episodeIndex';
import { encodeJellyfinId } from './ids';
import { buildEpisodesOf, buildSeasons, catalogCannotServe, episodeIdOf, fetchWindow, includeTypesFilter, knownListLength, listFilterKey, ratingFields, typesNarrowNothing, withSeasonAnimeIds } from './items';
import { excludedKey, withoutTitles } from './libraryFilters';
import { keepsUnderProfileCap, profileTags } from './profiles';
import { viewerAccountOwner } from './viewer';
import type { CatalogRef } from './views';
import { airedVideos } from './watched';

const logger = consola.withTag('Jellyfin');

export const DESCENDANTS_PAGE_MAX = 500;

export type DescendantKind = 'Season' | 'Episode';

interface Show {
  metaId: string;
  seriesId: string;
}

type Entry = { show: Show; at: number } & ({ kind: 'Season'; season: number } | { kind: 'Episode'; videoId: string });

interface Contents {
  entries: Record<DescendantKind, Entry[]>;
  complete: boolean;
}

export interface LibraryRequest {
  userUUID: string;
  config: any;
  serverId: string;
  catalog: CatalogRef;
  extras: Record<string, string>;
  excluded: Set<string> | null;
}

export interface DescendantsPage {
  kinds: DescendantKind[];
  sortBy: unknown;
  sortOrder: unknown;
  startIndex: number;
  limit: number;
}

export class LibraryUnavailable extends Error {}

const CANNOT_APPLY = new Set([
  'filters', 'isplayed', 'isfavorite', 'years', 'studios', 'studioids', 'officialratings', 'tags', 'mincommunityrating', 'seriesstatus',
  'excludeitemtypes', 'namestartswith', 'namestartswithorgreater', 'namelessthan', 'minpremieredate', 'maxpremieredate',
  'mindatelastsaved', 'mindatelastsavedforuser', 'indexnumber', 'parentindexnumber', 'adjacentto', 'excludeitemids', 'imagetypes', 'videotypes', 'person',
  'mincriticrating', 'minofficialrating', 'maxofficialrating', 'hasofficialrating', 'hasparentalrating',
  'hasthemesong', 'hasthemevideo', 'hassubtitles', 'hasspecialfeature', 'hastrailer', 'hasoverview', 'hasimdbid', 'hastmdbid', 'hastvdbid',
  'ishd', 'is4k', 'minwidth', 'minheight', 'maxwidth', 'maxheight', 'audiolanguages', 'subtitlelanguages',
  'artists', 'artistids', 'excludeartistids', 'albumartistids', 'contributingartistids', 'albums', 'albumids',
]);
const TRUE_OF_NONE = ['ismissing', 'isunaired', 'ismovie', 'isseries', 'isnews', 'iskids', 'issports', 'islocked', 'isplaceholder', 'is3d'];

export function descendantKindsAsked(query: Record<string, unknown>): DescendantKind[] | null {
  const asked = new Map(Object.entries(query).map(([key, value]) => [key.toLowerCase(), String(value ?? '').trim()]));
  const types = (asked.get('includeitemtypes') ?? '').split(',').map((type) => type.trim()).filter(Boolean);
  if (!types.length || !types.every((type) => type === 'Season' || type === 'Episode')) return null;
  if (asked.get('recursive')?.toLowerCase() === 'false') return null;
  if ([...CANNOT_APPLY].some((name) => asked.get(name))) return null;
  if (TRUE_OF_NONE.some((name) => asked.get(name)?.toLowerCase() === 'true')) return null;
  if ((asked.get('locationtypes') ?? '').split(',').includes('Virtual')) return null;
  return (['Season', 'Episode'] as const).filter((kind) => types.includes(kind));
}

const HOLD_MS = 10 * 60 * 1000;
const HOLD_INCOMPLETE_MS = 60 * 1000;
const HELD_ENTRIES_MAX = 500_000;

const held = new LRUCache<string, Contents>({
  maxSize: HELD_ENTRIES_MAX,
  sizeCalculation: ({ entries }) => Math.min(HELD_ENTRIES_MAX, 1 + entries.Season.length + entries.Episode.length),
  ttl: HOLD_MS,
});
const building = new Map<string, Promise<Contents>>();

function contentsKey({ userUUID, config, catalog, extras, excluded }: LibraryRequest): string {
  return JSON.stringify([
    userUUID, config?.configHash ?? '', viewerAccountOwner(), config?.jellyfinProfileId ?? '', profileTags(config), config?.ageRating ?? '', config?.allowUnratedContent ?? '',
    catalog.type, catalog.id, extras.genre ?? '', excludedKey(excluded),
  ]);
}

async function readShows({ userUUID, config, catalog, extras, excluded }: LibraryRequest): Promise<{ shows: Show[]; complete: boolean }> {
  const max = envInt('JELLYFIN_LIBRARY_DESCENDANTS_MAX_SHOWS', 500, 1);
  const tags = profileTags(config);
  const types = typesNarrowNothing(catalog, 'Series') ? undefined : 'Series';
  const keep = withoutTitles(includeTypesFilter(catalog.type, types), excluded);
  const keepKey = `${listFilterKey(types)}${excludedKey(excluded)}`;
  const ids = new Set<string>();
  let read = 0;
  let complete = true;
  for (;;) {
    const window = await fetchWindow(userUUID, catalog, read, max - read, extras, keep, tags, keepKey);
    read += window.items.length;
    for (const meta of window.items) if (meta?.id) ids.add(String(meta.id));
    if (window.failed) {
      const length = knownListLength(userUUID, catalog, extras, tags, keepKey);
      if (length === undefined ? !ids.size : read < Math.min(length, max)) throw new LibraryUnavailable(`${catalog.type}/${catalog.id} could not be read`);
      complete = false;
    }
    if (!window.hasMore || (!window.items.length && !window.truncated)) break;
    if (read >= max) {
      logger.info(`Library ${catalog.type}/${catalog.id} lists seasons and episodes for its first ${max} shows only (JELLYFIN_LIBRARY_DESCENDANTS_MAX_SHOWS)`);
      break;
    }
  }
  const shows = [...ids].map((metaId) => ({ metaId, seriesId: encodeJellyfinId({ k: 'series', t: catalog.type, i: metaId }) }));
  return { shows, complete };
}

const airedAll = (index: SeriesIndex): SeriesIndex['videos'] => [...airedVideos(index.videos), ...airedVideos(index.videos, 0)];

function entriesOf(show: Show, index: SeriesIndex, type: string, listed: Set<string>): Record<DescendantKind, Entry[]> {
  const videos = airedAll(index)
    .filter((video) => {
      const id = video.id && episodeIdOf(index, video, type);
      return id && !listed.has(id) && listed.add(id);
    })
    .sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || a.episode - b.episode);
  const seasons = new Map<number, Entry>();
  const episodes = videos.map((video): Entry => {
    const released = Date.parse(video.released ?? '');
    const at = Number.isFinite(released) ? released : -Infinity;
    if (video.season !== null && !seasons.has(video.season)) seasons.set(video.season, { kind: 'Season', show, at, season: video.season });
    return { kind: 'Episode', show, at, videoId: video.id };
  });
  return { Season: [...seasons.values()], Episode: episodes };
}

const READ_AT_ONCE = 25;

async function build(request: LibraryRequest): Promise<Contents> {
  const { userUUID, config, catalog } = request;
  const started = Date.now();
  const { shows, complete } = await readShows(request);
  const underCap = keepsUnderProfileCap(config);
  const entries: Contents['entries'] = { Season: [], Episode: [] };
  const listed = new Set<string>();
  let unread = 0;
  for (let from = 0; from < shows.length; from += READ_AT_ONCE) {
    const batch = shows.slice(from, from + READ_AT_ONCE);
    await warmSeriesIndex(userUUID, batch.map((show) => show.metaId));
    const read = await mapWithConcurrency(batch, envInt('JELLYFIN_SHELF_META_CONCURRENCY', 4, 1), async (show) => {
      const index = await seriesIndex(userUUID, show.metaId);
      if (!index) {
        unread++;
        return null;
      }
      return underCap({ Type: 'Series', ...ratingFields(index) }) ? { show, index } : null;
    });
    for (const kept of read) {
      if (!kept) continue;
      const found = entriesOf(kept.show, kept.index, catalog.type, listed);
      for (const entry of found.Season) entries.Season.push(entry);
      for (const entry of found.Episode) entries.Episode.push(entry);
    }
  }
  if (unread) logger.warn(`Library ${catalog.type}/${catalog.id}: ${unread} of ${shows.length} shows could not be read and are left out`);
  logger.debug(`Library ${catalog.type}/${catalog.id}: ${entries.Season.length} seasons and ${entries.Episode.length} episodes of ${shows.length} shows in ${Date.now() - started}ms`);
  return { entries, complete: complete && shows.length > 0 && !unread };
}

async function contentsOf(request: LibraryRequest, readingOn: boolean): Promise<Contents> {
  const key = contentsKey(request);
  const known = held.get(key, { updateAgeOnGet: readingOn });
  if (known) return known;
  const running = building.get(key);
  if (running) return running;
  const work = build(request)
    .then((contents) => {
      held.set(key, contents, { ttl: contents.complete ? HOLD_MS : HOLD_INCOMPLETE_MS });
      return contents;
    })
    .finally(() => building.delete(key));
  building.set(key, work);
  return work;
}

function ordered(entries: Entry[], sortBy: unknown, sortOrder: unknown): Entry[] {
  const key = String(sortBy ?? '').split(',')[0].trim().toLowerCase();
  if (key !== 'datecreated' && key !== 'premieredate') return entries;
  const sign = String(sortOrder ?? '').split(',')[0].trim().toLowerCase() === 'descending' ? -1 : 1;
  return [...entries].sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -sign : sign));
}

async function itemsFor(entries: Entry[], { userUUID, serverId, catalog }: LibraryRequest): Promise<any[]> {
  const byShow = new Map<Show, Entry[]>();
  for (const entry of entries) {
    const wanted = byShow.get(entry.show);
    if (wanted) wanted.push(entry);
    else byShow.set(entry.show, [entry]);
  }
  await warmSeriesIndex(userUUID, [...byShow.keys()].map((show) => show.metaId));

  const built = new Map<Entry, any>();
  await mapWithConcurrency([...byShow], envInt('JELLYFIN_SHELF_META_CONCURRENCY', 4, 1), async ([show, wanted]) => {
    const index = await seriesIndex(userUUID, show.metaId);
    if (!index) throw new LibraryUnavailable(`${show.metaId} could not be read`);
    const byId = new Map(index.videos.map((video) => [video.id, video]));
    const seasonsAsked = new Set(wanted.flatMap((entry) => (entry.kind === 'Season' ? [entry.season] : [])));
    const seasons = seasonsAsked.size
      ? await withSeasonAnimeIds(index, buildSeasons({ ...index, videos: airedAll(index) }, catalog.type, show.seriesId, serverId).filter((season) => seasonsAsked.has(season.IndexNumber)))
      : [];
    for (const entry of wanted) {
      if (entry.kind === 'Season') {
        built.set(entry, seasons.find((season) => season.IndexNumber === entry.season));
      } else {
        const video = byId.get(entry.videoId);
        if (video) built.set(entry, buildEpisodesOf(index, [video], catalog.type, show.seriesId, serverId)[0]);
      }
    }
  });
  return entries.map((entry) => built.get(entry)).filter(Boolean);
}

export function holdsShows(catalog: CatalogRef): boolean {
  return !catalogCannotServe(catalog, 'Series');
}

export async function libraryDescendants(request: LibraryRequest, page: DescendantsPage): Promise<{ items: any[]; total: number }> {
  const contents = await contentsOf(request, page.startIndex > 0);
  const { entries } = contents;
  const listed = page.kinds.length === 1 ? entries[page.kinds[0]] : [...entries.Season, ...entries.Episode];
  const wanted = page.limit ? ordered(listed, page.sortBy, page.sortOrder).slice(page.startIndex, page.startIndex + page.limit) : [];
  try {
    return { items: await itemsFor(wanted, request), total: listed.length };
  } catch (error) {
    const key = contentsKey(request);
    if (held.peek(key) === contents) held.delete(key);
    throw error;
  }
}
