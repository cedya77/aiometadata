// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import { addonFetch, isRefusedDestination, isResponseTooLarge, readCappedResponse } from '../../utils/outboundGuard';
import { isAnimeId } from './canonicalIds';
import type { ThemeRef } from './idsCodec';
import type { ThemeSong, ThemeSource } from './themeSongs';

// Theme songs from a JSON file whose address the person supplies: entries of a title and the links of its song.

const logger = consola.withTag('Jellyfin');
const { cacheWrapGlobal } = require('../getCache');
const buildInfo = require('../buildInfo');

const MAX_ENTRIES = 250_000;
const READ_STEP = 500;
const FAILURE_MS = 5 * 60_000;
const DEADLINE_MS = 30_000;
const DAY_MS = 86_400_000;
/** How many times more votes a show needs than any other of its name before the name alone means it. */
const CLEARLY = 3;

const MAIN_LABELS = ['main theme', 'opening theme', 'theme', 'theme song', 'main title', '', 'full theme', 'opening', 'intro'];
const COUNTRIES: Record<string, string> = { us: 'US', usa: 'US', uk: 'GB', bbc: 'GB' };
const CONTAINERS: Record<string, string> = { mp3: 'mp3', ogg: 'ogg', oga: 'ogg', opus: 'ogg', m4a: 'm4a', aac: 'aac', flac: 'flac', wav: 'wav' };

interface Row {
  id: number;
  name: string;
  url: string;
  container: string;
  label: number;
  labelYear: number | null;
  country: string | null;
  year: number | null;
  /** How closely the entry's own name agrees with its title, 0 the closest. */
  slug: number;
}

export interface ThemeIndex {
  count: number;
  names: Map<string, Row[]>;
  ids: Map<string, Row[]>;
  refs: Map<number, Row>;
}

export interface Show {
  names: string[];
  year: number | null;
  countries: string[];
  /** Whether the name alone means this show, and not another of the same name. */
  clear: boolean;
}

/** A name down to its letters and digits, without a leading article, so spellings of one title meet. */
export function nameKey(name: string): string {
  return name.normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f'’]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/).filter(Boolean)
    .filter((word, at, all) => word !== 'and' && !(at === 0 && all.length > 1 && /^(the|a|an)$/.test(word)))
    .join('');
}

const wordy = (slug: string): boolean => /[a-z]{3}/i.test(slug) && !/^[0-9a-f-]{16,}$/i.test(slug);

/** Entries can be filed under another show's title, which their own name gives away. Null for those. */
function slugRank(slug: string, title: string): number | null {
  if (!wordy(slug)) return 1;
  const key = nameKey(title);
  const plain = slug.replace(/_\((the|a|an)\)/ig, '');
  if (nameKey(plain) === key) return 0;
  const parts = plain.replace(/_?\([^)]*\)/g, '').split(/_{2,}|_?-_/);
  if (parts.some((_, at) => nameKey(parts.slice(0, at + 1).join(' ')) === key)) return 1;
  const base = nameKey(parts[0]);
  return base.length > 2 && key.startsWith(base) ? 2 : null;
}

const yearOf = (value: unknown): number | null => {
  const year = Number(value);
  return Number.isInteger(year) && year > 1900 && year < 2200 ? year : null;
};

function linkOf(sources: any): { url: string; container: string } | null {
  for (const source of Array.isArray(sources) ? sources : []) {
    let url: URL;
    try {
      url = new URL(String(source?.url ?? ''));
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue;
    const extension = /\.([a-z0-9]{2,4})$/i.exec(url.pathname)?.[1]?.toLowerCase() ?? '';
    const container = CONTAINERS[String(source.format ?? '').toLowerCase()] ?? CONTAINERS[extension];
    if (container) return { url: url.href, container };
  }
  return null;
}

const push = (map: Map<string, Row[]>, key: string, row: Row): void => {
  const held = map.get(key);
  if (held) held.push(row);
  else map.set(key, [row]);
};

/** Reads a file a little at a time, so a large one holds up nobody else's request. */
export async function readIndex(body: any): Promise<ThemeIndex> {
  const entries = Array.isArray(body) ? body : body?.entries;
  if (!Array.isArray(entries)) throw new Error('This file has no list of songs in it');
  const index: ThemeIndex = { count: 0, names: new Map(), ids: new Map(), refs: new Map() };
  for (const [at, entry] of entries.slice(0, MAX_ENTRIES).entries()) {
    if (at % READ_STEP === READ_STEP - 1) await new Promise((resolve) => { setImmediate(resolve); });
    const full = typeof entry?.title === 'string' ? entry.title.trim() : '';
    const link = full && linkOf(entry.sources);
    if (!link) continue;
    index.count++;
    const cut = full.lastIndexOf(' - ');
    const tail = cut > 0 ? full.slice(cut + 3).trim().toLowerCase() : '';
    const labelYear = /^(19|20)\d\d$/.test(tail) ? Number(tail) : null;
    const country = COUNTRIES[tail] ?? null;
    const named = tail && (MAIN_LABELS.includes(tail) || labelYear !== null || country !== null);
    const title = named ? full.slice(0, cut).trim() : full;
    const slug = slugRank(String(entry.slug ?? ''), title);
    const row: Row = {
      id: parseInt(createHash('sha256').update(`${link.url}\n${full}`).digest('hex').slice(0, 12), 16) || 1,
      name: full,
      ...link,
      label: named && !labelYear && !country ? MAIN_LABELS.indexOf(tail) : MAIN_LABELS.indexOf(''),
      labelYear,
      country,
      year: yearOf(entry.year),
      slug: slug ?? 3,
    };
    index.refs.set(row.id, row);
    const imdb = /^tt\d+$/.exec(String(entry.ids?.imdb ?? ''))?.[0];
    const tvdb = Number(entry.ids?.tvdb);
    // Another clip of a show carries the show's id as well, and is no theme.
    const theme = named || !tail;
    if (theme && imdb) push(index.ids, `imdb:${imdb}`, row);
    if (theme && Number.isInteger(tvdb) && tvdb > 0) push(index.ids, `tvdb:${tvdb}`, row);
    const key = nameKey(title);
    if (slug !== null && key) push(index.names, key, row);
  }
  return index;
}

const best = (rows: Row[]): Row | null => [...rows].sort((a, b) => a.label - b.label || a.slug - b.slug)[0] ?? null;

/** The song of a show by its name, or null when it could as well be another show's. */
export function pickByName(index: ThemeIndex, show: Show): Row | null {
  const near = (year: number | null): number => (year && show.year ? Math.abs(year - show.year) : 99);
  const rows = [...new Set(show.names.flatMap((name) => index.names.get(nameKey(name)) ?? []))]
    .filter((row) => !(row.year && show.year && near(row.year) > 1));
  const dated = rows.filter((row) => near(row.year) <= 1 || near(row.labelYear) <= 1);
  if (dated.length) {
    const closest = Math.min(...dated.map((row) => Math.min(near(row.year), near(row.labelYear))));
    return best(dated.filter((row) => Math.min(near(row.year), near(row.labelYear)) === closest));
  }
  const local = rows.filter((row) => row.country && show.countries.includes(row.country));
  if (local.length) return best(local);
  return show.clear ? best(rows.filter((row) => !row.labelYear && !row.country)) : null;
}

/** The file behind a link, a code page's link becoming the file itself. */
export function indexAddress(raw: unknown): string | null {
  let url: URL;
  try {
    url = new URL(String(raw ?? '').trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const page = url.hostname === 'github.com' ? /^\/([^/]+\/[^/]+)\/(?:blob|raw)\/(.+)$/.exec(url.pathname) : null;
  return page ? `https://raw.githubusercontent.com/${page[1]}/${page[2]}` : url.href;
}

interface Held { at: number; etag: string | null; index: ThemeIndex | null; error: string | null }

const held = new LRUCache<string, Held>({ max: 6 });
const reading = new Map<string, Promise<Held>>();

function whyNot(error: any): string {
  if (isRefusedDestination(error)) return 'That address is on a private network, which this server does not read from';
  if (isResponseTooLarge(error)) return 'That file is too large';
  if (error instanceof SyntaxError) return 'That link does not open a JSON file';
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'That link took too long to answer';
  return error?.shown || 'That link could not be read';
}

async function load(address: string, before: Held | undefined): Promise<Held> {
  try {
    const response = await addonFetch(address, {
      headers: {
        accept: 'application/json, text/plain;q=0.9, */*;q=0.1',
        'user-agent': `AIOMetadata/${buildInfo.version}`,
        ...(before?.index && before.etag ? { 'if-none-match': before.etag } : {}),
      },
      signal: AbortSignal.timeout(DEADLINE_MS),
    });
    if (response.status === 304 && before?.index) {
      await response.body?.cancel().catch(() => undefined);
      return { ...before, at: Date.now(), error: null };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw Object.assign(new Error(`status ${response.status}`), { shown: `That link answered ${response.status}` });
    }
    const text = await readCappedResponse(response, envInt('JELLYFIN_THEME_INDEX_MAX_MB', 40, 1) * 1024 * 1024);
    const body = JSON.parse(text);
    let index: ThemeIndex;
    try {
      index = await readIndex(body);
    } catch (error: any) {
      throw Object.assign(error, { shown: error.message });
    }
    if (!index.count) throw Object.assign(new Error('no songs'), { shown: 'This file has no songs in it' });
    logger.info(`Read ${index.count} theme songs from ${new URL(address).hostname}`);
    return { at: Date.now(), etag: response.headers.get('etag'), index, error: null };
  } catch (error: any) {
    logger.warn(`Theme song file on ${new URL(address).hostname} could not be read: ${error?.cause?.message || error?.message || error}`);
    return { at: Date.now(), etag: before?.etag ?? null, index: before?.index ?? null, error: whyNot(error) };
  }
}

/** A file's songs, read once for everyone. A copy past its day answers while the file is read again. */
async function indexAt(address: string, asked = false): Promise<Held> {
  const now = held.get(address);
  const age = now ? Date.now() - now.at : Infinity;
  if (now && age < (now.error ? (asked ? 0 : FAILURE_MS) : envInt('JELLYFIN_THEME_INDEX_TTL', DAY_MS / 1000, 60) * 1000)) return now;
  let read = reading.get(address);
  if (!read) {
    read = load(address, now).then((next) => {
      held.set(address, next);
      return next;
    }).finally(() => reading.delete(address));
    reading.set(address, read);
  }
  return now?.index && !asked ? now : read;
}

/** What a link holds, for the person pasting it. */
export async function checkIndex(raw: unknown): Promise<{ songs: number } | { error: string }> {
  const address = indexAddress(raw);
  if (!address) return { error: 'Needs to be an http or https link' };
  const { index, error } = await indexAt(address, true);
  return index && !error ? { songs: index.count } : { error: error ?? 'That link could not be read' };
}

/** A show's name, year and country, and whether another show of its name could be meant. */
async function showOf(tmdbId: string, config: any): Promise<Show> {
  return cacheWrapGlobal(`theme-show:${tmdbId}`, async () => {
    const { tvInfo, searchTv } = require('../getTmdb');
    const info = await tvInfo({ id: tmdbId, language: 'en-US' }, config);
    if (!info?.name) throw new Error(`no details for tmdb:${tmdbId}`);
    const names = [...new Set([info.name, info.original_name].filter((name) => name && nameKey(name)))] as string[];
    const keys = new Set(names.map(nameKey));
    const found = await searchTv({ query: info.name, language: 'en-US' }, config);
    if (!Array.isArray(found?.results)) throw new Error(`no search answer for tmdb:${tmdbId}`);
    const rivals = found.results.filter((one: any) => String(one.id) !== String(tmdbId) && (keys.has(nameKey(one.name ?? '')) || keys.has(nameKey(one.original_name ?? ''))));
    return {
      names,
      year: yearOf(String(info.first_air_date ?? '').slice(0, 4)),
      countries: info.origin_country ?? [],
      clear: rivals.every((one: any) => (info.vote_count ?? 0) >= CLEARLY * Math.max(1, one.vote_count ?? 0)),
    };
  }, envInt('JELLYFIN_THEME_SONGS_TTL', 7 * 24 * 60 * 60, 60));
}

const refOf = (row: Row | null): ThemeRef | null => (row ? { site: 'index', id: row.id } : null);

export const themeIndex: ThemeSource = {
  sites: ['index'],

  async refFor(descriptor, config) {
    const address = indexAddress(config?.jellyfinThemeSongsIndex);
    const index = address ? (await indexAt(address)).index : null;
    const id = String(descriptor.i ?? '');
    if (!index || !id) return null;
    const film = descriptor.k === 'movie';
    // An entry does not say what it is a song of, so a film is found by its id alone.
    if (film && !index.ids.size) return null;
    const { resolveAllIds } = require('../id-resolver');
    const ids = await resolveAllIds(id, isAnimeId(id) ? 'anime' : film ? 'movie' : 'series', config, {}, film ? ['imdb'] : ['tmdb', 'imdb', 'tvdb']);
    const byId = [ids?.imdbId && `imdb:${ids.imdbId}`, !film && ids?.tvdbId && `tvdb:${ids.tvdbId}`].flatMap((key) => (key && index.ids.get(key)) || []);
    if (byId.length || film) return refOf(best(byId));
    return ids?.tmdbId ? refOf(pickByName(index, await showOf(String(ids.tmdbId), config))) : null;
  },

  async songFor(ref, config): Promise<ThemeSong | null> {
    const address = indexAddress(config?.jellyfinThemeSongsIndex);
    const row = address ? (await indexAt(address)).index?.refs.get(ref.id) : null;
    return row ? { name: row.name, url: row.url, mimeType: '', size: null, container: row.container, supplied: true } : null;
  },
};
