// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const { normalizeJikanCatalogItemForCache }: any = require('./jikanCacheNormalizers');

/**
 * Filters and sorts a season's anime the way Jikan's /anime search does, for the
 * Discover filters Jikan's /seasons endpoint does not take. The season list holds
 * MAL's own season placement, which a date range cannot reproduce.
 */

const TYPE_LABELS: Record<string, string> = {
  tv: 'TV', movie: 'Movie', ova: 'OVA', special: 'Special', ona: 'ONA',
  music: 'Music', cm: 'CM', pv: 'PV', tv_special: 'TV Special',
};
const STATUS_LABELS: Record<string, string> = {
  airing: 'Currently Airing', complete: 'Finished Airing', upcoming: 'Not yet aired',
};
const RATING_LABELS: Record<string, string> = {
  g: 'G - All Ages', pg: 'PG - Children', pg13: 'PG-13 - Teens 13 or older',
  r17: 'R - 17+ (violence & profanity)', r: 'R+ - Mild Nudity', rx: 'Rx - Hentai',
};
const GENRE_HENTAI = 12;
const GENRE_EROTICA = 49;

/** Jikan's order_by values and the field each one sorts on. */
const SORT_FIELDS = [
  'mal_id', 'title', 'start_date', 'end_date', 'episodes', 'score',
  'scored_by', 'rank', 'popularity', 'members', 'favorites',
] as const;

interface SeasonEntry {
  item: any;
  type: string | null;
  status: string | null;
  rating: string | null;
  tags: number[];
  makers: number[];
  adult: boolean;
  keys: Record<string, number | string | null>;
}

const idsOf = (...lists: any[]): number[] =>
  lists.flatMap((list) => (Array.isArray(list) ? list : []).map((x: any) => Number(x?.mal_id)).filter(Number.isFinite));

const numberOr = (v: any): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function seasonEntryOf(raw: any): SeasonEntry {
  const demographics = idsOf(raw?.demographics);
  const genres = idsOf(raw?.genres);
  return {
    item: normalizeJikanCatalogItemForCache(raw),
    type: raw?.type ?? null,
    status: raw?.status ?? null,
    rating: raw?.rating ?? null,
    tags: idsOf(raw?.genres, raw?.demographics, raw?.themes, raw?.explicit_genres),
    makers: idsOf(raw?.producers, raw?.licensors, raw?.studios),
    adult: demographics.includes(GENRE_HENTAI) || demographics.includes(GENRE_EROTICA)
      || genres.includes(GENRE_HENTAI) || raw?.rating === RATING_LABELS.rx,
    keys: {
      mal_id: numberOr(raw?.mal_id),
      title: raw?.title ?? null,
      start_date: raw?.aired?.from ?? null,
      end_date: raw?.aired?.to ?? null,
      episodes: numberOr(raw?.episodes),
      score: numberOr(raw?.score),
      scored_by: numberOr(raw?.scored_by),
      rank: numberOr(raw?.rank),
      popularity: numberOr(raw?.popularity),
      members: numberOr(raw?.members),
      favorites: numberOr(raw?.favorites),
    },
  };
}

const idList = (v: any): number[] =>
  v === undefined || v === null || v === '' ? [] : String(v).split(',').map((s) => parseInt(s, 10)).filter(Number.isFinite);

function filterSeason(entries: SeasonEntry[], params: Record<string, any>): SeasonEntry[] {
  const type = params.type ? TYPE_LABELS[String(params.type)] : null;
  const status = params.status ? STATUS_LABELS[String(params.status)] : null;
  const rating = params.rating ? RATING_LABELS[String(params.rating)] : null;
  const genres = idList(params.genres);
  const excluded = idList(params.genres_exclude);
  const producers = idList(params.producers);
  const minScore = Number(params.min_score);
  const maxScore = Number(params.max_score);
  const sfw = params.sfw === true || params.sfw === 'true';

  return entries.filter((e) => {
    if (params.type && e.type !== type) return false;
    if (params.status && e.status !== status) return false;
    if (params.rating && e.rating !== rating) return false;
    if (genres.some((g) => !e.tags.includes(g))) return false;
    if (excluded.some((g) => e.tags.includes(g))) return false;
    if (producers.length && !producers.some((p) => e.makers.includes(p))) return false;
    const score = e.keys.score as number | null;
    if (minScore > 0 && !(score !== null && score >= minScore)) return false;
    if (maxScore < 10 && !(score !== null && score <= maxScore)) return false;
    if (sfw && e.adult) return false;
    return true;
  });
}

/**
 * A missing value sorts as the smallest, as in Jikan's search, so it leads an
 * ascending sort and trails a descending one. Ties keep the season's own order.
 */
function sortSeason(entries: SeasonEntry[], orderBy: any, sort: any): SeasonEntry[] {
  const field = SORT_FIELDS.find((f) => f === orderBy);
  if (!field) return entries;
  const direction = String(sort).toLowerCase() === 'desc' ? -1 : 1;
  const compare = (x: number | string | null, y: number | string | null): number => {
    if (x === null || y === null) return x === y ? 0 : x === null ? -1 : 1;
    return typeof x === 'string' ? x.localeCompare(String(y)) : (x as number) - (y as number);
  };
  return entries
    .map((e, index) => ({ e, index }))
    .sort((a, b) => compare(a.e.keys[field], b.e.keys[field]) * direction || a.index - b.index)
    .map(({ e }) => e);
}

export { SeasonEntry, seasonEntryOf, filterSeason, sortSeason };
module.exports = { seasonEntryOf, filterSeason, sortSeason };
