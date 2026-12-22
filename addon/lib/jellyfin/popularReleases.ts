// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { hasAgeRatingCap, tmdbCertificationFilter } from '../../utils/ageRating';
import { mapWithConcurrency } from '../../utils/concurrency';
import { resolveRatingCountry } from '../../utils/contentRating';
import { envInt } from '../../utils/envNumber';

const logger = consola.withTag('Jellyfin');

const DAY_MS = 24 * 60 * 60 * 1000;

type ReleaseKind = 'digital' | 'cinema';
/** A film TMDB lists, and the day it comes out. */
interface Release { row: any; day: string }

const CHOICES: Record<string, ReleaseKind[]> = {
  digital: ['digital'],
  cinema: ['cinema'],
  both: ['digital', 'cinema'],
};

const kindsOf = (config: any): ReleaseKind[] => CHOICES[config?.jellyfinPopularReleases] ?? [];

/** Tells apart the calendars this setting changes; empty while it is off. */
export function popularReleasesKey(config: any): string {
  const kinds = kindsOf(config);
  return kinds.length ? `:popular-${kinds.join('+')}-${resolveRatingCountry(config)}` : '';
}

/** Every spelling a film's meta is known by. */
export function filmKeys(meta: any): string[] {
  return [
    String(meta?.id ?? ''),
    meta?._tmdbId ? `tmdb:${meta._tmdbId}` : '',
    String(meta?._imdbId ?? meta?.imdb_id ?? ''),
  ].filter(Boolean);
}

/** The day a popular release is dated, on items whose time of day means nothing. */
export const RELEASE_DAY = Symbol('release day');

/** Noon in the country the date is for, which is that day there and in UTC alike. */
const noonOf = (day: string, country: string): number =>
  Number(require('../getMeta').resolveReleaseTimestamp(day, { originCountry: country, defaultHour: 12 }));

interface Month { first: string; last: string }

function monthsIn(from: number, to: number): Month[] {
  const months: Month[] = [];
  const start = new Date(from);
  for (let year = start.getUTCFullYear(), month = start.getUTCMonth(); Date.UTC(year, month, 1) <= to; month += 1) {
    months.push({
      first: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
      last: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
    });
  }
  return months;
}

/** One page of a month's films by popularity, one request for everyone it reads the same for, without the little known. */
async function popularPage(filter: Record<string, unknown>, month: Month, page: number, config: any): Promise<any[]> {
  const { cacheWrapGlobal } = require('../getCache');
  const moviedb: any = require('../getTmdb');
  const params = {
    include_adult: config?.includeAdult === true,
    include_video: false,
    language: config?.language || 'en-US',
    sort_by: 'popularity.desc',
    'release_date.gte': month.first,
    'release_date.lte': month.last,
    page,
    ...filter,
  };
  const found = await cacheWrapGlobal(`tmdb:discover:movie:${JSON.stringify(params)}`, () => moviedb.discoverMovie(params, config), envInt('JELLYFIN_POPULAR_RELEASES_TTL', 86400, 60));
  const leastPopular = envInt('JELLYFIN_POPULAR_RELEASES_MIN_POPULARITY', 20, 0);
  return (Array.isArray(found?.results) ? found.results : []).filter((row: any) => Number(row?.popularity) >= leastPopular);
}

const within = (day: string | null | undefined, month: Month): boolean => !!day && day >= month.first && day <= month.last;

/**
 * Films opening in cinemas in the person's country. With a country and a single release type asked for, TMDB dates each
 * row by the film's first release of that type there, so a film showing again carries its earlier date and is left out.
 */
async function cinemaReleases(month: Month, config: any): Promise<Release[]> {
  const region = resolveRatingCountry(config);
  // TMDB knows the cap's ratings as US ones, and matches nothing when they are asked of another country.
  const certification = region === 'US' ? tmdbCertificationFilter(config?.ageRating, 'movie') : null;
  const rows = await popularPage({ region, with_release_type: 3, ...(certification ?? {}) }, month, 1, config);
  return rows.map((row) => ({ row, day: row.release_date })).filter(({ day }) => within(day, month));
}

const PAGE_ROWS = 20;
const ENOUGH_FILMS = 10;
const DIGITAL_PAGES = 2;

/**
 * Films first out at home, digitally, on disc or on TV, in any country. TMDB lists them by month but dates them by their
 * main release, so each one's own dates are read. A film a year old is taken as out at home already, as elsewhere.
 */
async function digitalReleases(month: Month, config: any): Promise<Release[]> {
  const { movieReleaseDates } = require('../getTmdb');
  const { homeReleaseAt } = require('../../utils/releaseAvailability');
  const filter = {
    with_release_type: '4|5|6',
    'primary_release_date.gte': `${Number(month.first.slice(0, 4)) - 1}${month.first.slice(4)}`,
    ...(tmdbCertificationFilter(config?.ageRating, 'movie') ?? {}),
  };
  const out: Release[] = [];
  for (let page = 1; page <= DIGITAL_PAGES && out.length < ENOUGH_FILMS; page += 1) {
    const rows = await popularPage(filter, month, page, config);
    const days: Array<string | null> = await mapWithConcurrency(rows, envInt('TITLE_CARD_CONCURRENCY', 8, 1), async (row: any) => {
      const releaseDates = await movieReleaseDates(String(row.id), config).catch(() => null);
      const at = homeReleaseAt({ app_extras: { releaseDates } });
      return at ? new Date(at).toISOString().slice(0, 10) : null;
    });
    rows.forEach((row, i) => { if (within(days[i], month)) out.push({ row, day: days[i]! }); });
    if (rows.length < PAGE_ROWS) break;
  }
  return out;
}

const RELEASES: Record<ReleaseKind, (month: Month, config: any) => Promise<Release[]>> = { digital: digitalReleases, cinema: cinemaReleases };

/** What the person hides from search, by genre, word or keyword. Being unreleased is no reason to hide a film here. */
async function withoutHidden(metas: any[], config: any): Promise<any[]> {
  const { applyCatalogFilters } = require('../../utils/catalogFilters');
  return applyCatalogFilters(metas, {
    type: 'movie',
    config: { ...config, ageRating: undefined, hideUnreleasedDigitalSearch: false },
    catalogConfig: undefined,
    cleanId: 'search',
  });
}

/**
 * Popular films coming out between two times, digitally, in cinemas or both, as the person chose. A film in `listed`
 * is on a watchlist, which dates it its own way.
 */
export async function popularReleases(userUUID: string, config: any, serverId: string, from: number, to: number, listed: Set<string>): Promise<any[]> {
  const kinds = kindsOf(config);
  if (!kinds.length || !require('../getTmdb').hasTmdbKey(config)) return [];
  const { titleCards } = require('../titleCards');
  const { getGenreList } = require('../getGenreList');
  const { isAnimeTitle } = require('./canonicalIds');
  const { metaToBaseItem } = require('./items');
  const { metaFromTmdbRow } = require('./people');
  const { keepsUnderProfileCap } = require('./profiles');
  const { keepsAnimeOnly } = require('./trackerSource');

  const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const start = Math.max(from, today - envInt('JELLYFIN_CALENDAR_PAST_DAYS', 75, 0) * DAY_MS);
  const end = Math.min(to, today + (envInt('JELLYFIN_CALENDAR_FUTURE_DAYS', 365, 1) + 1) * DAY_MS);
  const wanted = monthsIn(start, end).flatMap((month) => kinds.map((kind) => ({ kind, month })));
  const lists: Release[][] = await mapWithConcurrency(wanted, envInt('TITLE_CARD_CONCURRENCY', 8, 1), ({ kind, month }: { kind: ReleaseKind; month: Month }) =>
    RELEASES[kind](month, config).catch((error: any) => {
      logger.warn(`Popular ${kind} releases for ${month.first.slice(0, 7)} could not be read: ${error?.message || error}`);
      return [];
    }));

  const country = resolveRatingCountry(config);
  const releases = new Map<string, { meta: any; days: Set<string> }>();
  const genres: Array<{ id: number; name: string }> = await getGenreList('tmdb', config?.language || 'en-US', 'movie', config);
  for (const { row, day } of lists.flat()) {
    const at = noonOf(day, country);
    const meta = metaFromTmdbRow(row, 'movie');
    if (!meta || at < from || at > to || filmKeys(meta).some((key) => listed.has(key))) continue;
    if (keepsAnimeOnly(config) && !isAnimeTitle(meta.id, 'movie')) continue;
    meta.genres = (row.genre_ids ?? []).map((id: number) => genres.find((genre) => genre.id === id)?.name).filter(Boolean);
    const held = releases.get(meta.id);
    if (held) held.days.add(day);
    else releases.set(meta.id, { meta, days: new Set([day]) });
  }

  const metas = await withoutHidden([...releases.values()].map((release) => release.meta), config);
  const cards: Array<any | null> = await titleCards(config, userUUID, metas);
  // Nobody picked these films, so with an age cap one without a rating is left out.
  const underCap = hasAgeRatingCap(config) ? keepsUnderProfileCap({ ...config, allowUnratedContent: false }) : () => true;
  return cards.flatMap((card, i) => {
    if (!card || filmKeys(card).some((key) => listed.has(key))) return [];
    const item = metaToBaseItem(card, 'movie', serverId, null);
    if (item.Type !== 'Movie' || !underCap(item)) return [];
    return [...releases.get(metas[i].id)!.days].map((day) => ({ ...item, PremiereDate: new Date(noonOf(day, country)).toISOString(), [RELEASE_DAY]: day }));
  });
}

/** A film in cinemas and out digitally within one answer is listed once: its next release, or its latest when all are past. */
export function oneDatePerFilm(items: any[], now = Date.now()): any[] {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const kept = new Map<string, any>();
  for (const item of items) {
    if (item.Type !== 'Movie') continue;
    const held = kept.get(item.Id);
    const at = Date.parse(item.PremiereDate);
    const heldAt = held ? Date.parse(held.PremiereDate) : NaN;
    if (!held || (heldAt < today ? at > heldAt : at >= today && at < heldAt)) kept.set(item.Id, item);
  }
  return items.filter((item) => item.Type !== 'Movie' || kept.get(item.Id) === item);
}
