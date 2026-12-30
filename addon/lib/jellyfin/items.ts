// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { createHash } from 'crypto';
import { countryName } from '../metaDetails';
import { imageTag, wideTag } from './imageTags';
import { LRUCache } from 'lru-cache';
import type { ListedTotal } from '../catalogPagination';
import { envInt } from '../../utils/envNumber';
import { encodeJellyfinId, jellyfinIdQueued, parseStremioId } from './ids';
import { isLiveJellyfinId, normaliseJellyfinId } from './idsCodec';
import { rememberSeriesRatingIds } from './seriesRatingIds';
import { EMPTY_USER_DATA } from './dto';
import { walkRecords } from './walkRecords';
import { placeholderSources } from './streams';
import redis from '../redisClient';
import type { CatalogRef } from './views';
import { viewerAccountOwner, viewerMarksUnaired, viewerProfile, viewerReadsExtensions, viewerWantsPeople } from './viewer';
import { SERVER_WATCHLIST_PREFIX } from '../serverWatchlist';
import { stampOf } from '../handpicked/store';
import { isHandpickedCatalog } from '../handpicked/types';
import { isLandscapeCatalogConfig } from '../../utils/catalogPosterShape';
import { configCatalogFor } from '../collectionBuilder/homeOrder';
import { shuffleMetas } from '../../utils/mergedCatalog';

const logger = consola.withTag('Jellyfin');

const TICKS_PER_MS = 10000;

export interface ItemImages {
  primary?: string;
  backdrop?: string;
  logo?: string;
  thumb?: string;
  /** Tags this item has been listed with under this configuration's art. */
  served?: string[];
}

const SERVED_TAGS_MAX = 12;

/** Both lists as one, the latest last, which is the end kept when there are too many. */
function joinTags(older: string[], newer: string[]): string[] {
  const latest = new Set(newer);
  return [...new Set(older.filter((tag) => !latest.has(tag))), ...latest].slice(-SERVED_TAGS_MAX);
}

function servedTags(held: ItemImages | undefined, urls: Array<string | undefined>): string[] {
  return joinTags(held?.served ?? [], urls.filter((url): url is string => Boolean(url)).map(imageTag));
}

/**
 * Whether a tag may be followed for this item. Art stored before tags were
 * recorded cannot tell, so it follows any tag as it always did.
 */
export function followsTag(images: ItemImages | undefined, tag: string): boolean {
  return !images?.served || images.served.includes(tag);
}

const imageCache = new LRUCache<string, ItemImages>({
  max: envInt('JELLYFIN_IMAGE_CACHE_MAX', 20000, 1),
  ttl: envInt('JELLYFIN_IMAGE_MEMO_TTL', 6 * 60 * 60, 60) * 1000,
});

// Apart, so that a long channel list leaves the titles' art in place.
const liveImageCache = new LRUCache<string, ItemImages>({
  max: envInt('JELLYFIN_LIVETV_IMAGE_CACHE_MAX', 20000, 1),
  ttl: envInt('JELLYFIN_IMAGE_MEMO_TTL', 6 * 60 * 60, 60) * 1000,
});

const imagesOf = (itemId: string): LRUCache<string, ItemImages> => (isLiveJellyfinId(itemId) ? liveImageCache : imageCache);

/**
 * Scoped by the configuration's settings: art depends on a user's providers,
 * language and keys, so two configurations that differ must not read each
 * other's. Held in Redis as well as in process, because a client keeps its item
 * ids across a restart and asks for their art before anything has rebuilt them.
 */
function imageKey(scope: string, itemId: string): string {
  return `${artScope(scope)}|${normaliseJellyfinId(itemId)}`;
}

const ART_SCOPE_SKIPPED = new Set([
  'userUUID',
  'addonIdentifier',
  'sessionId',
  'configHash',
  'lastModified',
  'configVersion',
  'catalogSetupComplete',
  'jellyfinUsers',
  'jellyfinUserName',
  'jellyfinUserAvatar',
  'jellyfinUserPin',
  'jellyfinUserLiveTv',
  'jellyfinAppPassword',
  'jellyfinContinueWatchingArt',
  'jellyfinPopularReleases',
  'jellyfinThemeSongs',
  'jellyfinThemeSongsIndex',
  'playbackReporting',
  'jellyfinScrobbling',
  'stremioScrobbling',
  'stremioLibraryWatchlist',
  'stremioScrobblingSince',
]);
const ART_SCOPE_SKIPPED_KEYS = new Set(['malTokenId', 'anilistTokenId', 'simklTokenId', 'traktTokenId', 'movieLensCredId', 'trakt', 'simkl']);
const artSignatures = new WeakMap<object, string>();
const artSignaturesByStamp = new LRUCache<string, string>({ max: 5000 });
const artScopes = new LRUCache<string, string>({ max: envInt('JELLYFIN_IMAGE_CACHE_MAX', 20000, 1) });

function artSignature(config: any): string {
  const held = artSignatures.get(config);
  if (held) return held;
  const stamp: string | undefined = require('../configCache').stampOf(config);
  const known = stamp ? artSignaturesByStamp.get(stamp) : undefined;
  if (known) {
    artSignatures.set(config, known);
    return known;
  }
  const view: Record<string, any> = {};
  for (const [field, value] of Object.entries(config)) {
    if (ART_SCOPE_SKIPPED.has(field) || field.startsWith('_') || field.endsWith('WatchTracking')) continue;
    view[field] = field === 'apiKeys' && value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([name]) => !ART_SCOPE_SKIPPED_KEYS.has(name)))
      : value;
  }
  const signature = `art-${createHash('sha256').update(JSON.stringify(view)).digest('hex').slice(0, 32)}`;
  artSignatures.set(config, signature);
  if (stamp) artSignaturesByStamp.set(stamp, signature);
  return signature;
}

export function noteArtScope(serverId: string, config: any): void {
  if (serverId && config && typeof config === 'object') artScopes.set(serverId, artSignature(config));
}

const artScope = (serverId: string): string => artScopes.get(serverId) ?? serverId;
const IMAGE_HASH_PREFIX = 'jf:img:';
const imageHash = (scope: string): string => `${IMAGE_HASH_PREFIX}${artScope(scope)}`;
const artHash = (tag: string): string => `jf:img:tag:all:${tag.slice(0, 2)}`;

const artByTag = new LRUCache<string, string>({
  max: envInt('JELLYFIN_IMAGE_CACHE_MAX', 20000, 1) * 2,
  ttl: envInt('JELLYFIN_IMAGE_MEMO_TTL', 6 * 60 * 60, 60) * 1000,
});
const imageField = (itemId: string): string => normaliseJellyfinId(itemId);

function imageTtl(): number {
  return envInt('JELLYFIN_IMAGE_URL_TTL', 7 * 24 * 60 * 60, 60);
}

// A listing remembers art item by item, so the writes are held back and sent
// as one command per scope rather than five per item.
const pendingImages = new Map<string, Map<string, string>>();
// Art remembered while memory held none for its item: the tags already stored for it are added before it is written.
const unjoined = new WeakSet<ItemImages>();
const pendingJoins = new Map<string, Map<string, ItemImages>>();
let imageFlushTimer: NodeJS.Timeout | null = null;
const IMAGE_FIELDS_PER_COMMAND = 500;

function scheduleImageFlush(): void {
  if (imageFlushTimer) return;
  imageFlushTimer = setTimeout(() => {
    imageFlushTimer = null;
    void flushRememberedImages();
  }, envInt('JELLYFIN_IMAGE_FLUSH_DELAY_MS', 250, 0));
  imageFlushTimer.unref?.();
}

async function joinStoredTags(joins: Map<string, Map<string, ItemImages>>, batches: Map<string, Map<string, string>>): Promise<void> {
  for (const [hash, records] of joins) {
    const entries = [...records];
    for (let at = 0; at < entries.length; at += IMAGE_FIELDS_PER_COMMAND) {
      const slice = entries.slice(at, at + IMAGE_FIELDS_PER_COMMAND);
      const stored: Array<string | null> = await redis.hmget(hash, ...slice.map(([field]) => field));
      slice.forEach(([field, images], index) => {
        let older: string[] = [];
        try {
          const served = stored[index] ? JSON.parse(stored[index] as string).served : null;
          if (Array.isArray(served)) older = served.map(String);
        } catch {
          older = [];
        }
        const joined: ItemImages = { ...images, served: joinTags(older, images.served ?? []) };
        batches.get(hash)?.set(field, JSON.stringify(joined));
        const key = `${hash.slice(IMAGE_HASH_PREFIX.length)}|${field}`;
        const cache = imagesOf(field);
        if (cache.peek(key) === images) cache.set(key, joined);
      });
    }
  }
}

export async function flushRememberedImages(): Promise<void> {
  if (imageFlushTimer) {
    clearTimeout(imageFlushTimer);
    imageFlushTimer = null;
  }
  if (!redis || pendingImages.size === 0) return;

  const batches = new Map(pendingImages);
  pendingImages.clear();
  const joins = new Map(pendingJoins);
  pendingJoins.clear();
  await joinStoredTags(joins, batches).catch(() => undefined);

  const ttl = imageTtl();
  // One hash per scope rather than a key per item: a key each grew to six
  // figures on a busy instance and slowed every scan of the keyspace.
  try {
    const tx = redis.multi();
    for (const [hash, fields] of batches) {
      // Spread arguments are bounded by the stack, so a burst of art goes in slices.
      const entries = [...fields];
      for (let at = 0; at < entries.length; at += IMAGE_FIELDS_PER_COMMAND) {
        const slice = entries.slice(at, at + IMAGE_FIELDS_PER_COMMAND);
        tx.hsetex(hash, 'EX', ttl, 'FIELDS', slice.length, ...slice.flat());
      }
      tx.expire(hash, ttl, 'NX').expire(hash, ttl, 'GT');
    }
    await tx.exec();
  } catch {
    // Art is a cache; a lost write is read from the meta again.
  }
}

function queueImageWrite(hash: string, field: string, value: string): void {
  let fields = pendingImages.get(hash);
  if (!fields) {
    fields = new Map<string, string>();
    pendingImages.set(hash, fields);
  }
  fields.set(field, value);
  scheduleImageFlush();
}

export function rememberArt(url: string | undefined): void {
  if (!url) return;
  const tag = imageTag(url);
  if (artByTag.get(tag) === url) return;
  artByTag.set(tag, url);
  if (redis) queueImageWrite(artHash(tag), tag, url);
}

export function rememberImages(scope: string, itemId: string, images: ItemImages): void {
  if (!images.primary && !images.backdrop && !images.logo && !images.thumb) return;

  const key = imageKey(scope, itemId);
  const cache = imagesOf(itemId);
  const held = cache.get(key);
  if (held?.served && held.primary === images.primary && held.backdrop === images.backdrop && held.logo === images.logo && held.thumb === images.thumb) return;

  rememberArt(images.primary);
  rememberArt(images.backdrop);
  rememberArt(images.logo);
  rememberArt(images.thumb);

  const stored: ItemImages = {
    primary: images.primary,
    backdrop: images.backdrop,
    logo: images.logo,
    thumb: images.thumb,
    served: servedTags(held, [images.primary, images.backdrop, images.logo, images.thumb]),
  };
  if (!held || unjoined.has(held)) unjoined.add(stored);
  storeImages(scope, itemId, key, stored);
}

function storeImages(scope: string, itemId: string, key: string, images: ItemImages): void {
  imagesOf(itemId).set(key, images);
  if (!redis) return;
  const hash = imageHash(scope);
  const field = imageField(itemId);
  if (unjoined.has(images)) {
    const joins = pendingJoins.get(hash) ?? new Map<string, ItemImages>();
    joins.set(field, images);
    pendingJoins.set(hash, joins);
  } else {
    pendingJoins.get(hash)?.delete(field);
  }
  queueImageWrite(hash, field, JSON.stringify(images));
}

/** Art an item is listed with that is not its own, such as a search source's poster. */
export async function rememberListedArt(scope: string, itemId: string, url: string): Promise<void> {
  rememberArt(url);
  await rememberListedTag(scope, itemId, imageTag(url));
}

/** The same for art another item already remembers, such as a show's landscape on its episode. */
export async function rememberListedTag(scope: string, itemId: string, tag: string): Promise<void> {
  const held = await recallImages(scope, itemId);
  if (held?.served?.includes(tag)) return;
  const listed: ItemImages = { ...held, served: joinTags(held?.served ?? [], [tag]) };
  if (held && unjoined.has(held)) unjoined.add(listed);
  storeImages(scope, itemId, imageKey(scope, itemId), listed);
}

export function hasArt(images: ItemImages | undefined): images is ItemImages {
  return Boolean(images && (images.primary || images.backdrop || images.logo || images.thumb));
}

export async function recallArt(tag: string): Promise<string | undefined> {
  const local = artByTag.get(tag);
  if (local) return local;
  if (!redis) return undefined;
  try {
    const stored = await redis.hget(artHash(tag), tag);
    if (!stored) return undefined;
    artByTag.set(tag, stored);
    return stored;
  } catch {
    return undefined;
  }
}

export async function recallImages(scope: string, itemId: string): Promise<ItemImages | undefined> {
  const key = imageKey(scope, itemId);
  const cache = imagesOf(itemId);
  const local = cache.get(key);
  if (local) return local;

  if (!redis) return undefined;

  try {
    const stored = await redis.hget(imageHash(scope), imageField(itemId));
    if (!stored) return undefined;
    const images = JSON.parse(stored) as ItemImages;
    cache.set(key, images);
    return images;
  } catch {
    return undefined;
  }
}

// A hung read gives the client its answer without it rather than holding it.
function routeTimeout(): number {
  return envInt('JELLYFIN_ROUTE_TIMEOUT_MS', 30000, 1000);
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * The catalog route owns id normalisation, per-source dispatch, cursors and
 * poster resolution. Calling its handler in process keeps the Jellyfin surface
 * and the Stremio surface on identical data instead of a second copy of that
 * dispatch drifting out of step, without a request to itself for every page.
 */
export async function fetchCatalogPage(
  userUUID: string,
  type: string,
  catalogId: string,
  extras: Record<string, string> = {},
  tags: string[] = [],
  unreleased = false
): Promise<any[] | null> {
  const parts = Object.entries(extras)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`);
  const extraSegment = parts.length ? `/${parts.join('&')}` : '';
  const profile = tags.length ? `?${tags.map((t) => `tag=${encodeURIComponent(t)}`).join('&')}` : '';
  const url = `/stremio/${encodeURIComponent(userUUID)}/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}${extraSegment}.json${profile}`;

  const owner = viewerAccountOwner();
  const memo = owner ? `${url}#${owner}` : url;

  if (failedPages.has(memo)) return null;
  try {
    const { invokeRoute } = require('../inProcessRoutes');
    const params = {
      userUUID, type, id: catalogId, forJellyfin: '1',
      ...(parts.length ? { extra: decodeParam(parts.join('&')) } : {}),
      ...(owner ? { accountOwner: owner } : {}),
      ...(unreleased ? { unreleased: '1' } : {}),
    };
    const reply = await invokeRoute('catalog', url, params, routeTimeout());
    if (reply.status < 200 || reply.status >= 300) {
      failedPages.set(memo, true);
      logger.debug(`Catalog ${type}/${catalogId} returned ${reply.status}`);
      return null;
    }
    const body: any = reply.body;
    const metas = Array.isArray(body?.metas) ? body.metas : [];
    if (typeof body?.rawLength === 'number') rawLengths.set(metas, body.rawLength);
    if (typeof body?.pageSize === 'number' && body.pageSize > 0) pageSizes.set(metas, body.pageSize);
    if (typeof body?.listed === 'number' && Number.isFinite(body.listed) && body.listed >= 0) listedCounts.set(metas, Math.floor(body.listed));
    else if (body?.listed && typeof body.listed === 'object') listedCounts.set(metas, body.listed);
    if (body?.served === true) servedPages.add(metas);
    if (body?.randomize === true) randomizedPages.add(metas);
    if (body?.partial === true) partialPages.add(metas);
    return metas;
  } catch (error: any) {
    failedPages.set(memo, true);
    logger.warn(`Catalog ${type}/${catalogId} failed: ${error?.message || error}; not asked again for ${envInt('JELLYFIN_CATALOG_RETRY', 60, 1)}s`);
    return null;
  }
}

const rawLengths = new WeakMap<any[], number>();
const pageSizes = new WeakMap<any[], number>();
// What the source said the whole list holds, on the pages that came with a count.
const listedCounts = new WeakMap<any[], ListedTotal>();
const servedPages = new WeakSet<any[]>();
const randomizedPages = new WeakSet<any[]>();
// Pages of a list its source is still reading, whose end is not yet the list's end.
const partialPages = new WeakSet<any[]>();
const servedCatalogs = new LRUCache<string, true>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_CATALOG_LENGTH_TTL', 3600, 60) * 1000,
});

function advanceOf(page: any[]): number {
  return rawLengths.get(page) ?? page.length;
}

// A page that failed is not asked again on the next open of the same row.
const failedPages = new LRUCache<string, true>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_CATALOG_RETRY', 60, 1) * 1000,
});

export interface Window {
  items: any[];
  hasMore: boolean;
  failed?: boolean;
  /** How long the list is, on a window that reached its end. */
  length?: number;
  /** How long the list is known to be, on a window with more behind it. */
  listed?: number;
  randomize?: boolean;
  /** A filtered walk that ran out of page budget before filling the window; more may follow. */
  truncated?: boolean;
  /** A filtered walk that reached its page ceiling and was taken as the end of the list. */
  capped?: boolean;
}

export function servedOrder(items: any[], window: Partial<Window>): any[] {
  return window.randomize ? shuffleMetas(items) : items;
}

/**
 * A flat ceiling silently truncates a window: a client asking for 200 with a
 * page of 20 needs ten pages before a single duplicate or filtered entry is
 * accounted for, and comes up short, which reads as the end of the list. The
 * budget follows what was asked for, with room for what gets dropped.
 */
function maxPages(needed = 0, pageLength = 0): number {
  const floor = envInt('JELLYFIN_CATALOG_MAX_PAGES', 10, 1);
  if (!needed || !pageLength) return floor;

  const slack = envInt('JELLYFIN_CATALOG_PAGE_SLACK', 5, 0);
  return Math.max(floor, Math.ceil(needed / pageLength) + slack);
}

const pageLengths = new LRUCache<string, number>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
});

const catalogLengths = new LRUCache<string, number>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_CATALOG_LENGTH_TTL', 3600, 60) * 1000,
});

// A rebuilt recommendation row can change length and order, so its lengths and
// walk positions are keyed by the rebuild it was served from. Read before the
// keys are built, so every process moves to a rebuild on its next request.
const rowGenerations = new LRUCache<string, string>({ max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1) });
const isRecommendationRow = (catalog: CatalogRef): boolean => catalog.id.startsWith('recommendations.');
const rowViewer = (userUUID: string): string => (viewerProfile() ? `${userUUID}#${viewerProfile()}` : userUUID);

async function readRowGeneration(userUUID: string, catalogs: CatalogRef[]): Promise<void> {
  if (catalogs.some((catalog) => isHandpickedCatalog(catalog.id))) {
    const lists = stampOf(userUUID);
    rowGenerations.set(lists, await require('../../utils/recommendations/refresh').rowStamp(lists).catch(() => ''));
  }
  if (!catalogs.some(isRecommendationRow)) return;
  const viewer = rowViewer(userUUID);
  const stamp = await require('../../utils/recommendations/refresh').rowStamp(viewer).catch(() => '');
  rowGenerations.set(viewer, stamp);
}

function lengthKeyFor(userUUID: string, catalog: CatalogRef, extras: Record<string, string>, tags: string[], keepKey = ''): string {
  const owner = viewerAccountOwner();
  const row = isRecommendationRow(catalog);
  const picked = isHandpickedCatalog(catalog.id);
  const viewer = catalog.id.startsWith(SERVER_WATCHLIST_PREFIX) || row || picked ? viewerProfile() : '';
  const generation = row ? rowGenerations.get(rowViewer(userUUID)) : picked ? rowGenerations.get(stampOf(userUUID)) : '';
  return `${userUUID}|${catalog.type}|${catalog.id}|${extras.genre ?? ''}|${extras.search ?? ''}|${tags.join(',')}|${keepKey}${owner ? `|@${owner}` : ''}${viewer ? `|#${viewer}` : ''}${generation ? `|g${generation}` : ''}${catalog.unreleased ? '|unreleased' : ''}`;
}

export function knownCatalogLength(userUUID: string, catalog: CatalogRef, extras: Record<string, string> = {}, tags: string[] = [], keepKey = ''): number | undefined {
  return catalogLengths.get(lengthKeyFor(userUUID, catalog, extras, tags, keepKey));
}

// The count a source gave for a whole catalog, held under the catalog's page key, and the catalogs whose first
// page came without one.
const sourceCounts = new LRUCache<string, ListedTotal>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_CATALOG_LENGTH_TTL', 3600, 60) * 1000,
});
const countless = new LRUCache<string, true>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_CATALOG_LENGTH_TTL', 3600, 60) * 1000,
});

function noteSourceCount(pageKey: string, page: any[] | null): void {
  const count = page ? listedCounts.get(page) : undefined;
  if (count === undefined) return;
  sourceCounts.set(pageKey, count);
  countless.delete(pageKey);
}

// Counts films and shows apart, and after the genre, where other sources may count the whole list.
const COUNTED_AS_ASKED = /^letterboxd\./;

/**
 * Whether the source's count of a catalog is the length of the list asked for: it is when nothing narrows the
 * list, or only item types do and every type the catalog serves is among them or is counted apart. A box set is not
 * asked of it.
 */
function sourceCountStands(catalog: { id: string; type: string }, extras: Record<string, string>, keepKey: string): boolean {
  if (extras.search || (extras.genre && !COUNTED_AS_ASKED.test(catalog.id))) return false;
  if (!keepKey) return true;
  // A key holds the item types first; anything after a separator is another filter.
  if (/[|#]/.test(keepKey)) return false;
  const wanted = wantedTypes(keepKey);
  if (!wanted || COUNTED_AS_ASKED.test(catalog.id)) return true;
  // A catalog not held to one type may hold films and shows alike.
  const serves = (!EXTERNAL_CATALOG.test(catalog.id) && CATALOG_SERVES[catalog.type]) || ['Movie', 'Series'];
  return serves.every((type) => type === 'BoxSet' || wanted.has(type));
}

function listLengthOf(lengthKey: string, pageKey: string, stands: boolean, keepKey: string): number | undefined {
  const held = catalogLengths.get(lengthKey);
  if (held !== undefined) return held;
  const count = stands ? sourceCounts.get(pageKey) : undefined;
  if (typeof count !== 'object') return count;
  const wanted = wantedTypes(keepKey);
  return (!wanted || wanted.has('Movie') ? count.Movie : 0) + (!wanted || wanted.has('Series') ? count.Series : 0);
}

/** Whether a catalog saved as one type turns out to hold films and shows. Only a source that counts them apart can tell. */
export async function holdsFilmsAndShows(userUUID: string, catalog: CatalogRef, extras: Record<string, string> = {}, tags: string[] = []): Promise<boolean> {
  if (!COUNTED_AS_ASKED.test(catalog.id)) return false;
  const pageKey = lengthKeyFor(userUUID, catalog, extras, tags);
  if (!sourceCounts.has(pageKey)) noteSourceCount(pageKey, await fetchCatalogPage(userUUID, catalog.type, catalog.id, extras, tags, catalog.unreleased));
  const count = sourceCounts.get(pageKey);
  return typeof count === 'object' && count.Movie > 0 && count.Series > 0;
}

/** How long a list is known to be: measured by a walk to its end, or else counted by its source where that count stands. */
export function knownListLength(userUUID: string, catalog: CatalogRef, extras: Record<string, string> = {}, tags: string[] = [], keepKey = ''): number | undefined {
  return listLengthOf(lengthKeyFor(userUUID, catalog, extras, tags, keepKey), lengthKeyFor(userUUID, catalog, extras, tags), sourceCountStands(catalog, extras, keepKey), keepKey);
}

/**
 * The list's known length, read from the catalog's first page when it is not held and the source's count would
 * stand. A source that answers without a count is not read again for one until the memo lapses.
 */
export async function learnListLength(userUUID: string, catalog: CatalogRef, extras: Record<string, string> = {}, tags: string[] = [], keepKey = ''): Promise<number | undefined> {
  await warmCatalogLengths(userUUID, [catalog], extras, tags, keepKey);
  const lengthKey = lengthKeyFor(userUUID, catalog, extras, tags, keepKey);
  const pageKey = lengthKeyFor(userUUID, catalog, extras, tags);
  const stands = sourceCountStands(catalog, extras, keepKey);
  const held = listLengthOf(lengthKey, pageKey, stands, keepKey);
  if (held !== undefined || !stands || countless.has(pageKey)) return held;

  const first = await fetchWindow(userUUID, catalog, 0, 1, extras, undefined, tags)
    .catch((): Window => ({ items: [], hasMore: false, failed: true }));
  const learned = listLengthOf(lengthKey, pageKey, stands, keepKey);
  if (learned === undefined && !first.failed) countless.set(pageKey, true);
  return learned;
}

/** How many titles one page of the catalog holds, once a window has read one. */
export function knownPageLength(userUUID: string, catalog: CatalogRef, extras: Record<string, string> = {}, tags: string[] = []): number | undefined {
  return pageLengths.get(lengthKeyFor(userUUID, catalog, extras, tags));
}

const walkConcurrency = (): number => envInt('JELLYFIN_CATALOG_WALK_CONCURRENCY', 4, 1);
const lengthTtl = (): number => envInt('JELLYFIN_CATALOG_LENGTH_TTL', 3600, 60);
const catalogLengthRedisKey = (key: string): string => `jf:len:v3:catalog:${key}`;
const pageLengthRedisKey = (key: string): string => `jf:len:v2:page:${key}`;

function rememberLength(kind: 'catalog' | 'page', key: string, value: number): void {
  (kind === 'catalog' ? catalogLengths : pageLengths).set(key, value);
  if (!redis) return;
  const at = kind === 'catalog' ? catalogLengthRedisKey(key) : pageLengthRedisKey(key);
  redis.set(at, String(value), 'EX', lengthTtl()).catch(() => undefined);
}

function forgetCatalogLength(key: string): void {
  catalogLengths.delete(key);
  if (redis) redis.del(catalogLengthRedisKey(key)).catch(() => undefined);
}

export async function warmCatalogLengths(userUUID: string, catalogs: CatalogRef[], extras: Record<string, string> = {}, tags: string[] = [], keepKey = ''): Promise<void> {
  if (!redis || catalogs.length === 0) return;
  await readRowGeneration(userUUID, catalogs);
  const wanted: Array<{ kind: 'catalog' | 'page'; key: string; at: string }> = [];
  for (const catalog of catalogs) {
    const lengthKey = lengthKeyFor(userUUID, catalog, extras, tags, keepKey);
    const pageKey = lengthKeyFor(userUUID, catalog, extras, tags);
    if (!catalogLengths.has(lengthKey)) wanted.push({ kind: 'catalog', key: lengthKey, at: catalogLengthRedisKey(lengthKey) });
    if (!pageLengths.has(pageKey)) wanted.push({ kind: 'page', key: pageKey, at: pageLengthRedisKey(pageKey) });
  }
  if (wanted.length === 0) return;
  try {
    const stored: Array<string | null> = await redis.mget(...wanted.map((w) => w.at));
    wanted.forEach((w, i) => {
      const raw = stored[i];
      if (raw === null || raw === undefined || raw === '') return;
      const value = Number(raw);
      if (Number.isFinite(value) && value >= 0) (w.kind === 'catalog' ? catalogLengths : pageLengths).set(w.key, value);
    });
  } catch {
  }
}

// Where a client walking a catalog in order stopped: the catalog position after
// its last item, and what it has been shown. Repeats are dropped from a window, so
// a client's position runs behind the catalog's, and mapping the next StartIndex
// back by page would show the tail of the last page again and lose a title.
const WALK_CURSOR_MAX_IDS = 5000;

const walks = walkRecords<{ raw: number }>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  maxIds: 200 * WALK_CURSOR_MAX_IDS,
  ttlMs: envInt('JELLYFIN_WALK_CURSOR_TTL', 600, 60) * 1000,
  seenCap: WALK_CURSOR_MAX_IDS,
});

const EMPTY_RESTARTS_MAX = 3;
const emptyRestarts = new LRUCache<string, number>({
  max: envInt('JELLYFIN_PAGE_LENGTH_CACHE_MAX', 2000, 1),
  ttl: envInt('JELLYFIN_WALK_CURSOR_TTL', 600, 60) * 1000,
});

/**
 * `skip` is an absolute offset, but the catalog route rounds it up to a whole
 * page for a stable cache key, so an offset landing mid-page silently loses the
 * items before the next boundary. Stremio never hits that because it advances
 * skip by what it was handed; a Jellyfin client picks offsets from its own grid.
 *
 * Asking only on boundaries and trimming the remainder here keeps every request
 * on the page numbers the warmer already wrote.
 */
export async function fetchWindow(
  userUUID: string,
  catalog: CatalogRef,
  startIndex: number,
  limit: number,
  extras: Record<string, string> = {},
  keep?: (meta: any) => boolean,
  tags: string[] = [],
  keepKey = '',
  pick?: (metas: any[]) => Promise<any[]>
): Promise<Window> {
  const filtering = !!keep || !!pick;
  await readRowGeneration(userUUID, [catalog]);
  const lengthKey = lengthKeyFor(userUUID, catalog, extras, tags, keepKey);
  const pageKey = lengthKeyFor(userUUID, catalog, extras, tags);
  let pageLength = pageLengths.get(pageKey);

  if (!pageLength && startIndex > 0 && !filtering) {
    const probe = await fetchCatalogPage(userUUID, catalog.type, catalog.id, extras, tags, catalog.unreleased);
    noteSourceCount(pageKey, probe);
    if (probe && advanceOf(probe) > 0) {
      pageLength = pageSizes.get(probe) ?? advanceOf(probe);
      rememberLength('page', pageKey, pageLength);
    }
  }

  // A window resumes where a walk stopped. Short of that place, only a filtered one reads on from an earlier place,
  // as it has to count its way there anyway; any other jump goes straight to its page. A filtered walk that found
  // nothing leaves a place at its own start, so asking again reads on instead of over the same pages.
  const found = pageLength && (startIndex > 0 || filtering) ? walks.resume(lengthKey, startIndex) : null;
  const resumed = found && (filtering || found.place.at === startIndex) ? found : null;
  const cursor = resumed ? { raw: resumed.place.state.raw, seen: resumed.seen } : undefined;
  const minRaw = cursor ? cursor.raw : 0;

  let sequential = servedCatalogs.has(pageKey);
  const alignedSkip = sequential
    ? (cursor ? cursor.raw : filtering ? 0 : startIndex)
    : cursor ? Math.floor(cursor.raw / pageLength!) * pageLength! : filtering ? 0 : pageLength ? Math.floor(startIndex / pageLength) * pageLength : startIndex;
  let offset = resumed ? startIndex - resumed.place.at : startIndex - alignedSkip;

  const collected: any[] = [];
  const rawAt: number[] = [];
  const seen = new Set<string>(cursor?.seen);
  let skip = alignedSkip;
  let pages = 0;
  let exhausted = false;
  let failed = false;
  let randomize = false;
  let partial = false;

  // A length counts what a client was shown, which runs behind the catalog's own
  // positions a cursor walks by, so it would end that walk early.
  const knownLength = filtering || cursor ? undefined : catalogLengths.get(lengthKey);
  const minPage = envInt('JELLYFIN_CATALOG_MIN_PAGE', 10, 1);
  const ceilingPages = envInt('JELLYFIN_FILTER_SCAN_MAX_PAGES', 50, 1);
  // A filter on item types alone keeps most of a catalog, as a plain browse does, so only the others stop at the ceiling.
  const sparse = !!pick || keepKey.includes('|');
  // One request reads only so many pages of such a filter, so a jump deep into one fills over a few requests rather
  // than reading to the ceiling at once.
  const perRequest = envInt('JELLYFIN_FILTER_PAGES_PER_REQUEST', 10, 1);
  const budgetFor = (length: number): number => {
    const wanted = maxPages((offset + limit) * (filtering ? 2 : 1), length);
    return sparse ? Math.min(wanted, perRequest) : wanted;
  };
  let budget = budgetFor(pageLength || 0);
  let capped = false;
  let stop = false;
  let staleRun = 0;
  // Titles found past a held length mean the list has grown since it was measured.
  const outgrown = (): boolean => knownLength !== undefined && collected.length > 0 && alignedSkip + collected.length > knownLength;

  while (!stop && collected.length < offset + limit && pages < budget) {
    // At a held length one page more is read; past it the walk ends, unless that page found new titles.
    const atKnownEnd = knownLength !== undefined && skip >= knownLength && !outgrown();
    if (atKnownEnd && skip !== knownLength) {
      exhausted = true;
      break;
    }
    if (sparse && pageLength && skip >= ceilingPages * pageLength) {
      capped = true;
      exhausted = true;
      break;
    }

    const wanted = offset + limit - collected.length;
    const ahead = pageLength && !sequential && !atKnownEnd
      ? Math.max(1, Math.min(walkConcurrency(), Math.ceil(wanted / pageLength), budget - pages))
      : 1;
    const skips: number[] = [];
    for (let i = 0; i < ahead; i++) skips.push(skip + i * (pageLength || 0));

    const first = pages === 0;
    const fetched = await Promise.all(skips.map((at) => fetchCatalogPage(userUUID, catalog.type, catalog.id, {
      ...extras,
      ...(at > 0 ? { skip: String(at) } : {}),
    }, tags, catalog.unreleased)));
    pages += skips.length;

    for (let i = 0; i < fetched.length; i++) {
      const page = fetched[i];
      if (!page) {
        failed = true;
        stop = true;
        break;
      }
      noteSourceCount(pageKey, page);
      if (randomizedPages.has(page)) randomize = true;
      if (partialPages.has(page)) partial = true;
      if (servedPages.has(page) && !sequential) {
        sequential = true;
        servedCatalogs.set(pageKey, true);
      }
      const advance = advanceOf(page);
      if (advance === 0) {
        exhausted = true;
        stop = true;
        break;
      }

      if (first && i === 0 && !pageLength && (pageSizes.has(page) || advance >= minPage)) {
        pageLength = pageSizes.get(page) ?? advance;
        rememberLength('page', pageKey, pageLength);
        budget = budgetFor(pageLength);
      }

      const candidates: Array<{ meta: any; at: number }> = [];
      let fresh = 0;
      for (let j = 0; j < page.length; j++) {
        const meta = page[j];
        if (skips[i] + j < minRaw) {
          fresh += 1;
          continue;
        }
        const key = meta?.id ? String(meta.id) : null;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        fresh += 1;
        if (keep && !keep(meta)) continue;
        candidates.push({ meta, at: skips[i] + j });
      }
      const picked = pick && candidates.length ? new Set(await pick(candidates.map((c) => c.meta))) : null;
      for (const candidate of candidates) {
        if (picked && !picked.has(candidate.meta)) continue;
        collected.push(candidate.meta);
        rawAt.push(candidate.at);
      }

      const size = pageLength || minPage;
      const filteredOut = page.length === 0 && advance > 0;
      staleRun = fresh > 0 || filteredOut ? 0 : staleRun + 1;
      const dropped = !sequential && advance < size && advance * 2 >= size && staleRun < 2;
      skip = skips[i] + (dropped ? size : advance);
      if ((advance < size && !dropped) || staleRun >= 2) {
        exhausted = true;
        stop = true;
        break;
      }
      if (sequential) break;
    }
  }

  // Only a window placed exactly may record the list's length or leave a cursor: one mapped from a page number
  // is off by the repeats before it, and would carry that into every later page.
  const exact = filtering || startIndex === 0 || !!cursor;
  const ended = exhausted && !failed;
  const reached = startIndex - offset + collected.length;
  if (ended && exact && !partial) rememberLength('catalog', lengthKey, reached);
  else if (outgrown()) forgetCatalogLength(lengthKey);
  // A filter known only by its function, or a pick on the viewer's own state, keeps less than the source counted.
  const listLength = listLengthOf(lengthKey, pageKey, !pick && (!keep || !!keepKey) && sourceCountStands(catalog, extras, keepKey), keepKey);

  // Duplicates are dropped above, so trimming by count would cut into the window
  // itself; the offset only ever covers items that came before startIndex.
  if (offset > collected.length) offset = collected.length;
  const items = collected.slice(offset, offset + limit);

  // A filtered walk that stopped without overfilling read everything before `skip`: what it did not keep there was
  // filtered out. Stopping short of the window means the budget ran out first.
  const scannedToSkip = filtering && !exhausted && !failed && collected.length <= offset + limit;
  let truncated = scannedToSkip && collected.length < offset + limit;

  // A filtered window that found nothing and leaves no place to read on from starts over each time, and a client told
  // there is more keeps asking. After a few starts over at the same place, the list ends there instead.
  let closed = false;
  if (truncated && items.length === 0 && (!resumed || pick)) {
    const restartKey = `${lengthKey}#${startIndex}`;
    const restarts = (emptyRestarts.get(restartKey) ?? 0) + 1;
    if (restarts >= EMPTY_RESTARTS_MAX) {
      closed = true;
      truncated = false;
      capped = true;
      emptyRestarts.delete(restartKey);
    } else {
      emptyRestarts.set(restartKey, restarts);
    }
  }

  if (exact && items.length > 0) {
    const shown = collected.slice(0, offset + items.length).map((meta) => String(meta.id));
    const raw = scannedToSkip ? skip : rawAt[offset + items.length - 1] + 1;
    walks.save(lengthKey, resumed, shown, startIndex + items.length, { raw });
  } else if (truncated && !pick) {
    // Not for a pick on the viewer's own state: a title marked after this read would sit before the place, unseen.
    walks.save(lengthKey, resumed, collected.slice(0, offset).map((meta) => String(meta.id)), reached, { raw: skip });
  }

  if (closed) logger.debug(`Filtered walk of ${catalog.type}/${catalog.id} ended with nothing found and no place to read on from (${keepKey || 'no key'})`);
  else if (capped) logger.debug(`Filtered walk of ${catalog.type}/${catalog.id} stopped at its ${ceilingPages}-page ceiling (${keepKey || 'no key'})`);

  // A walk cut short by its page budget has more behind it, even if the window is short.
  const hasMore = !closed && (collected.length > offset + limit || (!exhausted && !failed));

  return {
    items,
    hasMore,
    ...(failed ? { failed: true } : {}),
    // An exact window that ended has just recorded its own length; any other reports the one held.
    ...(ended && listLength !== undefined ? { length: listLength } : {}),
    ...(hasMore && listLength !== undefined ? { listed: listLength } : {}),
    ...(randomize ? { randomize: true } : {}),
    ...(truncated ? { truncated: true } : {}),
    ...(capped ? { capped: true } : {}),
  };
}

export function parseRuntimeTicks(runtime: any): number | null {
  if (typeof runtime !== 'string') return null;
  const hours = /(\d+)\s*h/.exec(runtime);
  const minutes = /(\d+)\s*min/.exec(runtime);
  const total = (hours ? Number(hours[1]) * 60 : 0) + (minutes ? Number(minutes[1]) : 0);
  return total > 0 ? total * 60 * 1000 * TICKS_PER_MS : null;
}

function parseRating(value: any): number | null {
  const parsed = parseFloat(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

const PER_ENTRY_ANIME = /^(kitsu|mal|anilist|anidb):/i;

// A season-per-entry anime shares the series' IMDb, TMDB and TVDB ids with its
// siblings, and a client folds items with the same provider ids into one.
function providerIds(meta: any): Record<string, string> {
  const ids: Record<string, string> = {};
  if (PER_ENTRY_ANIME.test(String(meta.id ?? ''))) {
    if (meta._malId) ids.MyAnimeList = String(meta._malId);
    if (meta._kitsuId) ids.Kitsu = String(meta._kitsuId);
    if (meta._anilistId) ids.AniList = String(meta._anilistId);
    if (meta._anidbId) ids.AniDB = String(meta._anidbId);
    return ids;
  }
  if (meta._imdbId || meta.imdb_id) ids.Imdb = String(meta._imdbId || meta.imdb_id);
  if (meta._tmdbId) ids.Tmdb = String(meta._tmdbId);
  if (meta._tvdbId) ids.Tvdb = String(meta._tvdbId);
  return ids;
}

const LINKS: Array<[string, string, (id: string, show: boolean) => string]> = [
  ['Imdb', 'IMDb', (id) => `https://www.imdb.com/title/${id}`],
  ['Tmdb', 'TMDB', (id, show) => `https://www.themoviedb.org/${show ? 'tv' : 'movie'}/${id}`],
  ['Tvdb', 'TheTVDB', (id, show) => `https://thetvdb.com/dereferrer/${show ? 'series' : 'movie'}/${id}`],
  ['MyAnimeList', 'MyAnimeList', (id) => `https://myanimelist.net/anime/${id}`],
  ['AniList', 'AniList', (id) => `https://anilist.co/anime/${id}`],
  ['Kitsu', 'Kitsu', (id) => `https://kitsu.app/anime/${id}`],
  ['AniDB', 'AniDB', (id) => `https://anidb.net/anime/${id}`],
];

function externalUrls(ids: Record<string, string>, show: boolean): Array<{ Name: string; Url: string }> {
  return LINKS.filter(([key]) => ids[key]).map(([key, name, url]) => ({ Name: name, Url: url(ids[key], show) }));
}

const CONTINUING = new Set(['continuing', 'returning series', 'running', 'ongoing', 'currently airing', 'current', 'releasing']);
const ENDED = new Set(['ended', 'canceled', 'cancelled', 'finished airing', 'finished']);

export function seriesStatus(meta: any): 'Continuing' | 'Ended' | undefined {
  const status = String(meta.status ?? '').trim().toLowerCase().replace(/[\s_]+/g, ' ');
  if (CONTINUING.has(status)) return 'Continuing';
  if (ENDED.has(status)) return 'Ended';
  const info = String(meta.releaseInfo ?? '');
  if (/\d{4}\s*[-\u2013]\s*$/.test(info)) return 'Continuing';
  if (/\d{4}\s*[-\u2013]\s*\d{4}/.test(info)) return 'Ended';
  return undefined;
}

function endDate(meta: any): string | null {
  const end = /\d{4}\s*[-\u2013]\s*(\d{4})/.exec(String(meta.releaseInfo ?? ''))?.[1];
  return end ? new Date(Date.UTC(Number(end), 11, 31)).toISOString() : null;
}

export function personIdOf(member: { name?: unknown; tmdbId?: unknown; tvdbId?: unknown } | null | undefined): string {
  const source = Number(member?.tvdbId) > 0 ? { s: 'tvdb' as const, x: Number(member!.tvdbId) }
    : Number(member?.tmdbId) > 0 ? { s: 'tmdb' as const, x: Number(member!.tmdbId) } : {};
  return encodeJellyfinId({ k: 'person', n: String(member?.name || ''), ...source });
}

function peopleFrom(meta: any, serverId: string): any[] {
  const extras = meta.app_extras || {};
  const person = (member: any, type: string, role: string) => {
    const id = personIdOf(member);
    // A client only asks for a portrait when the tag is present, so registering
    // the photo and setting it have to happen together.
    if (member?.photo) rememberImages(serverId, id, { primary: member.photo });
    return { Name: member?.name, Id: id, Role: role, Type: type, PrimaryImageTag: member?.photo ? imageTag(member.photo) : undefined };
  };
  const list = (value: unknown) => (Array.isArray(value) ? value : []);

  const people = list(extras.cast).slice(0, 20).map((m: any) => person(m, 'Actor', m?.character || m?.role || ''));
  const directors = list(extras.directors).length ? list(extras.directors) : list(meta.director).map((name: any) => ({ name }));
  for (const d of directors) people.push(person(d, 'Director', ''));
  for (const w of list(extras.writers)) people.push(person(w, 'Writer', ''));

  const seen = new Set<string>();
  return people.filter((p: any) => p.Name && !seen.has(`${p.Type}|${p.Id}`) && seen.add(`${p.Type}|${p.Id}`));
}

export function originalLanguage(meta: any): string | null {
  const { languageCode } = require('./streams');
  const { subtitleLanguage } = require('./subtitles');
  const raw = meta?._originalLanguage || meta?._providerArt?.originalLanguage || (meta?._providerArt?.anime ? 'ja' : null);
  return raw ? subtitleLanguage(String(raw), languageCode) || null : null;
}

// A direct video link plays in the client's own player, so those go first.
function remoteTrailers(meta: any): any[] {
  const streams = Array.isArray(meta.trailerStreams) ? meta.trailerStreams : [];
  const direct = streams
    .filter((t: any) => typeof t?.url === 'string' && /^https?:\/\//i.test(t.url))
    .map((t: any) => ({ Name: t.title || 'Trailer', Url: t.url }));
  const youtube = streams
    .map((t: any) => ({ title: t?.title, id: typeof t?.ytId === 'string' ? t.ytId.match(/^[A-Za-z0-9_-]{11}(?![A-Za-z0-9_-])/)?.[0] : undefined }))
    .filter((t: any) => t.id)
    .map((t: any) => ({ Name: t.title || 'Trailer', Url: `https://www.youtube.com/watch?v=${t.id}` }));
  return [...direct, ...youtube].slice(0, envInt('JELLYFIN_MAX_TRAILERS', 8, 1));
}

const EPOCH_DATE = new Date(0).toISOString();

/** Jellyfin's sort key: the name lowercased with a leading article dropped. */
export function sortNameFor(name: any): string {
  return String(name ?? '').trim().toLowerCase().replace(/^(the|a|an)\s+/, '');
}

function isoDate(value: any): string | null {
  const at = value instanceof Date ? value.getTime() : Date.parse(String(value ?? ''));
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

function premiereDate(meta: any): string | null {
  const released = isoDate(meta.released);
  if (released) return released;
  const year = parseInt(String(meta.year || meta.releaseInfo || ''), 10);
  return Number.isFinite(year) ? new Date(Date.UTC(year, 0, 1)).toISOString() : null;
}

export function productionYear(meta: any): number | null {
  const raw = String(meta.year || meta.releaseInfo || '').slice(0, 4);
  const year = parseInt(raw, 10);
  return Number.isFinite(year) ? year : null;
}

export type SortValues = { SortName: string; PremiereDate: string | null; ProductionYear: number | null; CommunityRating: number | null };

/** The values a title sorts on, the same ones metaToBaseItem gives it, so a list can be ordered before its titles are built. */
export function sortValuesOf(meta: any): SortValues {
  return { SortName: sortNameFor(meta.name), PremiereDate: premiereDate(meta), ProductionYear: productionYear(meta), CommunityRating: parseRating(meta.imdbRating) };
}

export function jellyfinTypeFor(metaType: string): 'Movie' | 'Series' {
  return metaType === 'movie' || metaType === 'anime.movie' ? 'Movie' : 'Series';
}

export function isBoxSetMeta(meta: any): boolean {
  return String(meta?.id ?? '').startsWith('tvdbc:');
}

function itemTypeOf(meta: any, mediaType: string): 'Movie' | 'Series' | 'BoxSet' {
  return isBoxSetMeta(meta) ? 'BoxSet' : jellyfinTypeFor(meta?.type || mediaType);
}

export function ratingFields(meta: any): { OfficialRating: string | null; CustomRating?: string | null } {
  const extras = meta?.app_extras;
  const rating = extras?.certification || null;
  const local = extras?.certifications ? extras.certificationLocal || rating : rating;
  return local === rating ? { OfficialRating: rating } : { OfficialRating: local, CustomRating: rating };
}

export function metaToBaseItem(
  meta: any,
  mediaType: string,
  serverId: string,
  parentId: string | null
): any {
  const itemType = itemTypeOf(meta, mediaType);
  const kind = itemType === 'Series' ? 'series' : 'movie';
  const id = encodeJellyfinId({ k: kind, t: mediaType, i: String(meta.id) });

  const wide = meta.posterShape === 'landscape' && Boolean(meta.poster);
  const images: ItemImages = {
    primary: meta.poster || undefined,
    backdrop: meta.background || undefined,
    logo: meta.logo || undefined,
    thumb: (wide ? meta.poster : meta.landscapePoster) || undefined,
  };
  rememberImages(serverId, id, images);

  const imageTags: Record<string, string> = {};
  if (images.primary) imageTags.Primary = imageTag(images.primary);
  if (images.logo) imageTags.Logo = imageTag(images.logo);
  if (images.thumb) imageTags.Thumb = imageTag(images.thumb);
  if (wide) imageTags.Primary = wideTag(imageTags.Thumb);
  const ids = providerIds(meta);
  if (itemType === 'Series') rememberSeriesRatingIds(id, meta);
  const sorted = sortValuesOf(meta);

  return {
    Name: meta.name,
    SortName: sorted.SortName,
    Id: id,
    ServerId: serverId,
    Etag: id,
    Type: itemType,
    MediaType: itemType === 'Movie' ? 'Video' : 'Unknown',
    IsFolder: itemType !== 'Movie',
    ParentId: parentId,
    Overview: meta.description || null,
    ProductionYear: sorted.ProductionYear,
    PremiereDate: sorted.PremiereDate,
    DateCreated: sorted.PremiereDate ?? EPOCH_DATE,
    Genres: Array.isArray(meta.genres) ? meta.genres : [],
    GenreItems: (Array.isArray(meta.genres) ? meta.genres : []).map((g: string) => ({
      Name: g,
      Id: encodeJellyfinId({ k: 'genre', t: mediaType, c: 'all', g }),
    })),
    CommunityRating: sorted.CommunityRating,
    ...ratingFields(meta),
    RunTimeTicks: itemType === 'BoxSet' ? null : parseRuntimeTicks(meta.runtime),
    ProviderIds: ids,
    ExternalUrls: externalUrls(ids, itemType === 'Series'),
    People: viewerWantsPeople() ? peopleFrom(meta, serverId) : [],
    Studios: studiosOf(meta),
    Tags: Array.isArray(meta.keywords) ? meta.keywords : [],
    Taglines: typeof meta.tagline === 'string' && meta.tagline ? [meta.tagline] : [],
    ProductionLocations: countriesOf(meta),
    RemoteTrailers: remoteTrailers(meta),
    OriginalLanguage: originalLanguage(meta),
    ImageTags: imageTags,
    BackdropImageTags: images.backdrop ? [imageTag(images.backdrop)] : [],
    ImageBlurHashes: {},
    UserData: { ...EMPTY_USER_DATA, Key: id, ItemId: id },
    LocationType: 'FileSystem',
    PrimaryImageAspectRatio: wide ? 16 / 9 : 0.6666666666666666,
    CanDelete: false,
    CanDownload: itemType === 'Movie',
    PlayAccess: 'Full',
    LockedFields: [],
    LockData: false,
    ChildCount: itemType === 'BoxSet' && Array.isArray(meta.videos) ? meta.videos.length : null,
    ...(itemType === 'Movie' ? { EnableMediaSourceDisplay: true, MediaSources: placeholderSources(id) } : {}),
    ...(itemType === 'Series' ? { Status: seriesStatus(meta), EndDate: endDate(meta), ...airScheduleOf(meta) } : {}),
  };
}

export function studioNamesOf(meta: any): string[] {
  return [...new Set([...(Array.isArray(meta?.studios) ? meta.studios : []), ...(Array.isArray(meta?.networks) ? meta.networks : [])].filter((name) => typeof name === 'string' && name))];
}

/** A title's studios as Id descriptors, carrying the provider and its id where the title's metadata named them. */
export function studioDescriptorsOf(meta: any): Array<{ k: 'studio'; n: string; s?: 'tmdb-company' | 'tmdb-network' | 'tvdb' | 'mal'; x?: number }> {
  const refs: any[] = Array.isArray(meta?._studioRefs) ? meta._studioRefs : [];
  return studioNamesOf(meta).map((name) => {
    const ref = refs.find((candidate) => candidate?.name === name);
    return ref ? { k: 'studio' as const, n: name, s: ref.source, x: Number(ref.id) } : { k: 'studio' as const, n: name };
  });
}

/** The Id titles carried for a studio before studio Ids could be decoded; still matched for links clients kept. */
export function legacyStudioId(name: string): string {
  return createHash('md5').update(`studio:${name}`).digest('hex');
}

// A page names the same few studios on many titles; each Id is worked out once, as encoding one costs several cache writes.
const studioIds = new Map<string, string>();
const STUDIO_IDS_MAX = 20000;

function studioIdOf(descriptor: ReturnType<typeof studioDescriptorsOf>[number]): string {
  const key = `${descriptor.n}\u0000${descriptor.s ?? ''}\u0000${descriptor.x ?? ''}`;
  const known = studioIds.get(key);
  // An Id whose save failed is encoded again, which queues it to be saved once more.
  if (known && jellyfinIdQueued(known)) return known;
  if (!known && studioIds.size >= STUDIO_IDS_MAX) studioIds.clear();
  const id = encodeJellyfinId(descriptor);
  studioIds.set(key, id);
  return id;
}

function studiosOf(meta: any): any[] {
  return studioDescriptorsOf(meta).map((descriptor) => ({ Name: descriptor.n, Id: studioIdOf(descriptor) }));
}

function countriesOf(meta: any): string[] {
  if (Array.isArray(meta.countries) && meta.countries.length) return meta.countries.map((country: string) => countryName(String(country)));
  return typeof meta.country === 'string' ? meta.country.split(', ').filter(Boolean).map(countryName) : [];
}

function airScheduleOf(meta: any): any {
  if (!Array.isArray(meta.airDays) || !meta.airDays.length) return {};
  return { AirDays: meta.airDays, ...(typeof meta.airTime === 'string' && meta.airTime ? { AirTime: meta.airTime } : {}) };
}

export function isLandscapeCatalog(config: any, catalog: { id: string; type: string }): boolean {
  return isLandscapeCatalogConfig(config, configCatalogFor(config, catalog));
}

export function showLandscape(items: any[]): void {
  for (const item of items) {
    const art = item?.ImageTags?.Thumb ?? item?.BackdropImageTags?.[0];
    if (!art) continue;
    item.ImageTags = { ...item.ImageTags, Primary: wideTag(art) };
    item.PrimaryImageAspectRatio = 16 / 9;
  }
}

export interface ChildPageOptions {
  filters: string[];
  sortBy: string;
  descending: boolean;
  startIndex: number;
  limit: number;
}

/**
 * Watched state is owed to the page a client asked for, not to every episode of
 * a long show. A client filtering on played is the exception: each child has to
 * be judged before it can be left out.
 */
export async function pageChildren(
  children: any[],
  options: ChildPageOptions,
  applyState: (items: any[]) => Promise<void>
): Promise<{ page: any[]; total: number }> {
  const wantsPlayed = options.filters.includes('IsPlayed');
  const wantsUnplayed = options.filters.includes('IsUnplayed');

  let kept = children;
  if (wantsPlayed || wantsUnplayed) {
    await applyState(kept);
    if (wantsPlayed) kept = kept.filter((child: any) => child.UserData?.Played === true);
    if (wantsUnplayed) kept = kept.filter((child: any) => child.UserData?.Played !== true);
  }

  if (options.sortBy.includes('IndexNumber')) {
    kept = [...kept].sort((a: any, b: any) =>
      ((a.ParentIndexNumber ?? 0) - (b.ParentIndexNumber ?? 0)) || ((a.IndexNumber ?? 0) - (b.IndexNumber ?? 0))
    );
    if (options.descending) kept.reverse();
  }

  const page = kept.slice(options.startIndex, options.startIndex + options.limit);
  if (!wantsPlayed && !wantsUnplayed) await applyState(page);

  return { page, total: kept.length };
}

/** A Jellyfin list parameter, sent separated or repeated. */
function listParam(value: unknown, separator: RegExp): string[] {
  return (Array.isArray(value) ? value : [value])
    .filter((entry) => entry !== undefined && entry !== null)
    .flatMap((entry) => String(entry).split(separator))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

const timeOf = (value: unknown): number | null => {
  const at = Date.parse(String(value ?? ''));
  return Number.isFinite(at) ? at : null;
};

const SORT_VALUES: Record<string, (item: any) => number | string | null> = {
  communityrating: (item) => (typeof item?.CommunityRating === 'number' ? item.CommunityRating : null),
  premieredate: (item) => timeOf(item?.PremiereDate),
  productionyear: (item) => (typeof item?.ProductionYear === 'number' ? item.ProductionYear : null),
  datecreated: (item) => timeOf(item?.DateCreated),
  sortname: (item) => item?.SortName ?? item?.Name ?? null,
};

const NAME_ORDER = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// A missing value sorts lowest, so it comes last when descending.
function compareSortValues(a: number | string | null, b: number | string | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? -1 : 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return NAME_ORDER.compare(String(a), String(b));
}

/** The SortBy keys sortItems orders by, lowercased; empty when it would leave a list as it is. */
export function sortKeys(sortBy: unknown): string[] {
  return listParam(sortBy, /,/).map((key) => key.toLowerCase()).filter((key) => key === 'random' || key in SORT_VALUES);
}

/** Orders a list by SortBy and SortOrder; a key without its own order takes the first, and unknown keys change nothing. */
export function sortItems(items: any[], sortBy: unknown, sortOrder: unknown): any[] {
  const orders = listParam(sortOrder, /,/).map((order) => (order.toLowerCase() === 'descending' ? -1 : 1));
  const plan: { value: (item: any) => number | string | null; sign: number }[] = [];
  for (const [index, key] of listParam(sortBy, /,/).entries()) {
    const sign = orders[index] ?? orders[0] ?? 1;
    if (key.toLowerCase() === 'random') {
      const draw = new Map(items.map((item) => [item, Math.random()]));
      plan.push({ value: (item) => draw.get(item) ?? null, sign });
      continue;
    }
    const value = SORT_VALUES[key.toLowerCase()];
    if (value) plan.push({ value, sign });
  }
  if (!plan.length) return items;
  return [...items].sort((a, b) => {
    for (const { value, sign } of plan) {
      const order = compareSortValues(value(a), value(b));
      if (order) return order * sign;
    }
    return 0;
  });
}

/** The tags a request filters on, lowercased; null when it names none. */
export function wantedTags(value: unknown): Set<string> | null {
  const tags = listParam(value, /[|,]/).map((tag) => tag.toLowerCase());
  return tags.length ? new Set(tags) : null;
}

export const ANIME_TAG = 'anime';

/** Whether an item carries one of the tags; anime is also known from where a title is listed. */
export function hasWantedTag(item: any, tags: Set<string>, anime: boolean): boolean {
  if (anime && tags.has(ANIME_TAG)) return true;
  return (Array.isArray(item?.Tags) ? item.Tags : []).some((tag: unknown) => tags.has(String(tag).toLowerCase()));
}

export function isAnimeCatalogType(type: unknown): boolean {
  return type === 'anime' || String(type ?? '').startsWith('anime.');
}

/** The same decision filterByIncludeTypes makes, taken on a meta. */
/** The item types a request filters to, when it names any of the kinds a catalog holds. */
function wantedTypes(includeItemTypes: string | undefined): Set<string> | null {
  if (!includeItemTypes) return null;
  const wanted = new Set(includeItemTypes.split(',').map((t) => t.trim()).filter(Boolean));
  return wanted.has('Movie') || wanted.has('Series') || wanted.has('BoxSet') ? wanted : null;
}

/** The ratings a request keeps, from Jellyfin's pipe-separated OfficialRatings; null keeps every title. */
function wantedRatings(officialRatings: unknown): Set<string> | null {
  const list = String(officialRatings ?? '').split(/[|,]/).map((rating) => rating.trim().toUpperCase()).filter(Boolean);
  return list.length ? new Set(list) : null;
}

/** The rating a title is shown with, as its OfficialRating. */
export function officialRatingOf(meta: any): string | null {
  return ratingFields(meta).OfficialRating;
}

/** The years a request keeps, from Jellyfin's comma or pipe separated Years; null keeps every title. */
export function wantedYears(years: unknown): Set<number> | null {
  const list = String(years ?? '').split(/[|,]/).map((year) => Number(year.trim())).filter((year) => Number.isInteger(year) && year > 0);
  return list.length ? new Set(list) : null;
}

/** The studios a request keeps: lowercased names, Ids titles carried before studio Ids decoded, and provider ids where known. */
export interface StudioFilter {
  names: Set<string>;
  legacy: Set<string>;
  refs: Array<{ name: string; source: 'tmdb-company' | 'tmdb-network' | 'tvdb' | 'mal'; id: number }>;
}

function fromStudio(meta: any, studios: StudioFilter): boolean {
  return studioNamesOf(meta).some((name) => studios.names.has(name.toLowerCase()) || studios.legacy.has(legacyStudioId(name)));
}

/** The keyword, rating, series status and folder filters a request names; each is null when it names none. */
export interface ExtraFilters {
  tags: Set<string> | null;
  minRating: number | null;
  statuses: Set<string> | null;
  folders: 'folder' | 'item' | null;
}

// Jellyfin's series statuses as titles here carry them; one no title carries, such as Unreleased, matches none.
const SERIES_STATUSES: Record<string, string> = { continuing: 'Continuing', ended: 'Ended', unreleased: 'Unreleased' };

export function extraFiltersOf(query: Record<string, unknown>): ExtraFilters {
  const rating = parseRating(query.MinCommunityRating ?? query.minCommunityRating);
  const statuses = String(query.SeriesStatus ?? query.seriesStatus ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => SERIES_STATUSES[s.toLowerCase()] ?? s);
  const filters = String(query.Filters ?? query.filters ?? '').split(',').map((f) => f.trim());
  return {
    tags: wantedTags(query.Tags ?? query.tags),
    minRating: rating,
    statuses: statuses.length ? new Set(statuses) : null,
    folders: filters.includes('IsFolder') ? 'folder' : filters.includes('IsNotFolder') ? 'item' : null,
  };
}

function passesExtra(meta: any, mediaType: string, extra: ExtraFilters): boolean {
  if (extra.tags) {
    const anime = extra.tags.has(ANIME_TAG) && (isAnimeCatalogType(mediaType) || PER_ENTRY_ANIME.test(String(meta?.id ?? '')));
    const keywords = (Array.isArray(meta?.keywords) ? meta.keywords : []).map((k: unknown) => String(k).toLowerCase());
    if (!anime && !keywords.some((k: string) => extra.tags!.has(k))) return false;
  }
  if (extra.minRating !== null && (parseRating(meta?.imdbRating) ?? -1) < extra.minRating) return false;
  const type = itemTypeOf(meta, mediaType);
  if (extra.statuses && !(type === 'Series' && extra.statuses.has(seriesStatus(meta) ?? ''))) return false;
  if (extra.folders === 'folder' && type === 'Movie') return false;
  if (extra.folders === 'item' && type !== 'Movie') return false;
  return true;
}

const hasExtra = (extra?: ExtraFilters | null): extra is ExtraFilters =>
  Boolean(extra && (extra.tags || extra.minRating !== null || extra.statuses || extra.folders));

/** Keeps the titles of the asked types and, when asked, ratings, years, studios and the extra filters; a title lacking the field matches none. */
export function includeTypesFilter(
  mediaType: string,
  includeItemTypes: string | undefined,
  officialRatings?: unknown,
  years?: unknown,
  studios?: StudioFilter | null,
  extra?: ExtraFilters | null
): ((meta: any) => boolean) | undefined {
  const wanted = wantedTypes(includeItemTypes);
  const ratings = wantedRatings(officialRatings);
  const yearSet = wantedYears(years);
  const extras = hasExtra(extra) ? extra : null;
  if (!wanted && !ratings && !yearSet && !studios && !extras) return undefined;

  return (meta: any) =>
    (!wanted || wanted.has(itemTypeOf(meta, mediaType)))
    && (!ratings || ratings.has(String(officialRatingOf(meta) ?? '').toUpperCase()))
    && (!yearSet || yearSet.has(productionYear(meta) ?? -1))
    && (!studios || fromStudio(meta, studios))
    && (!extras || passesExtra(meta, mediaType, extras));
}

function extraKey(extra?: ExtraFilters | null): string {
  if (!hasExtra(extra)) return '';
  return [
    extra.tags ? `|tags:${[...extra.tags].sort().join('|')}` : '',
    extra.minRating !== null ? `|minrating:${extra.minRating}` : '',
    extra.statuses ? `|status:${[...extra.statuses].sort().join('|')}` : '',
    extra.folders ? `|folders:${extra.folders}` : '',
  ].join('');
}

/** What a filtered list's lengths and cursors are held under: its types, and each other filter only when it names one. */
export function listFilterKey(includeItemTypes: unknown, officialRatings?: unknown, years?: unknown, studios?: StudioFilter | null, extra?: ExtraFilters | null): string {
  const ratings = wantedRatings(officialRatings);
  const yearSet = wantedYears(years);
  const studioKey = studios ? `|studios:${[...[...studios.names].sort(), ...[...studios.legacy].sort()].join('|')}` : '';
  return `${includeItemTypes ? String(includeItemTypes) : ''}${ratings ? `|ratings:${[...ratings].sort().join('|')}` : ''}${yearSet ? `|years:${[...yearSet].sort((a, b) => a - b).join('|')}` : ''}${studioKey}${extraKey(extra)}`;
}

// A catalog built here holds only its declared type: films and TVDB collections in a movie one, shows in a
// series one. An external addon's catalog is not held to its type, so it is filtered item by item.
const CATALOG_SERVES: Record<string, string[]> = { movie: ['Movie', 'BoxSet'], series: ['Series'] };
const EXTERNAL_CATALOG = /^(custom|stremthru)\./;

/** Whether a catalog can hold none of the asked types, so a filtered read passes it by unread. */
export function catalogCannotServe(catalog: { id: string; type: string }, includeItemTypes: string | undefined): boolean {
  const serves = CATALOG_SERVES[catalog.type];
  const wanted = wantedTypes(includeItemTypes);
  if (!serves || !wanted || EXTERNAL_CATALOG.test(catalog.id)) return false;
  return !serves.some((type) => wanted.has(type));
}

export function typesNarrowNothing(catalog: { id: string; type: string }, includeItemTypes: string | undefined): boolean {
  const serves = CATALOG_SERVES[catalog.type];
  const wanted = wantedTypes(includeItemTypes);
  if (!serves || !wanted || EXTERNAL_CATALOG.test(catalog.id)) return false;
  const held = catalog.id === 'tvdb.collections' ? ['BoxSet'] : serves.filter((type) => type !== 'BoxSet');
  return held.every((type) => wanted.has(type));
}

export function filterByIncludeTypes(items: any[], includeItemTypes: string | undefined): any[] {
  if (!includeItemTypes) return items;
  const wanted = new Set(
    includeItemTypes.split(',').map((t) => t.trim()).filter(Boolean)
  );
  if (wanted.size === 0) return items;
  return items.filter((item) => wanted.has(item.Type));
}

const metaMemo = new LRUCache<string, any>({
  max: envInt('JELLYFIN_META_MEMO_MAX', 300, 1),
  ttl: envInt('JELLYFIN_META_MEMO_TTL', 60, 1) * 1000,
});
const metaInFlight = new Map<string, Promise<any | null>>();
const NO_META = Symbol('no meta');

function episodeKindExtension(video: any): any {
  const filler = (video.isFiller ?? video.filler) === true;
  const recap = (video.isRecap ?? video.recap) === true;
  return filler || recap ? { aiostreams: { ...(filler ? { filler: true } : {}), ...(recap ? { recap: true } : {}) } } : {};
}

export async function fetchMeta(
  userUUID: string,
  stremioType: string,
  id: string
): Promise<any | null> {
  return readMeta(userUUID, stremioType, id, false);
}

export async function fetchMetaBeforeArt(userUUID: string, stremioType: string, id: string): Promise<any | null> {
  return readMeta(userUUID, stremioType, id, true);
}

async function readMeta(
  userUUID: string,
  stremioType: string,
  id: string,
  beforeArt: boolean
): Promise<any | null> {
  const config = await require('../configApi').loadSharedConfig(userUUID).catch(() => null);
  const key = `${userUUID}|${config?.configHash ?? ''}|${stremioType}|${id}${beforeArt ? '|raw' : ''}`;
  const held = metaMemo.get(key);
  if (held === NO_META) return null;
  if (held) return held;
  const running = metaInFlight.get(key);
  if (running) return running;

  const url = `/stremio/${encodeURIComponent(userUUID)}/meta/${encodeURIComponent(stremioType)}/${encodeURIComponent(id)}.json`;
  const work = (async () => {
    try {
      const { invokeRoute } = require('../inProcessRoutes');
      const reply = await invokeRoute('meta', url, { userUUID, type: stremioType, id, forJellyfin: '1', ...(beforeArt ? { beforeArt: '1' } : {}) }, routeTimeout());
      if (reply.status < 200 || reply.status >= 300) {
        logger.debug(`Meta ${stremioType}/${id} returned ${reply.status}`);
        return null;
      }
      const body: any = reply.body;
      const meta = body?.meta ?? null;
      if (meta) {
        metaMemo.set(key, meta);
        if (stremioType === 'series' && !beforeArt) require('./episodeIndex').rememberSeriesIndex(userUUID, config, id, meta);
      } else {
        metaMemo.set(key, NO_META);
      }
      return meta;
    } catch (error: any) {
      logger.warn(`Meta ${stremioType}/${id} failed: ${error?.message || error}`);
      return null;
    } finally {
      metaInFlight.delete(key);
    }
  })();
  metaInFlight.set(key, work);
  return work;
}

function seasonNumbersFrom(videos: any[]): number[] {
  const seasons = new Set<number>();
  for (const video of videos) {
    if (Number.isInteger(video?.season)) seasons.add(video.season);
  }
  return [...seasons].sort((a, b) => a - b);
}

function parentArt(meta: any, seriesId: string, serverId: string): Record<string, any> {
  const images: ItemImages = {
    primary: meta.poster || undefined,
    backdrop: meta.background || undefined,
    logo: meta.logo || undefined,
    thumb: meta.landscapePoster || undefined,
  };
  if (serverId && seriesId) rememberImages(serverId, seriesId, images);

  const art: Record<string, any> = {};
  if (images.primary) art.SeriesPrimaryImageTag = imageTag(images.primary);
  if (images.backdrop) {
    art.ParentBackdropItemId = seriesId;
    art.ParentBackdropImageTags = [imageTag(images.backdrop)];
  }
  if (images.logo) {
    art.ParentLogoItemId = seriesId;
    art.ParentLogoImageTag = imageTag(images.logo);
  }
  if (images.thumb) {
    art.ParentThumbItemId = seriesId;
    art.ParentThumbImageTag = imageTag(images.thumb);
    art.SeriesThumbImageTag = art.ParentThumbImageTag;
  }
  return art;
}

export function buildSeasons(
  meta: any,
  mediaType: string,
  seriesId: string,
  serverId: string
): any[] {
  const videos = Array.isArray(meta?.videos) ? meta.videos : [];
  const numbers = seasonNumbersFrom(videos);

  const seasonPosters = meta?.app_extras?.seasonPosters;
  const byNumber = seasonPosters && !Array.isArray(seasonPosters) ? seasonPosters : undefined;

  const art = parentArt(meta, seriesId, serverId);
  return numbers.map((season) => {
    const id = encodeJellyfinId({ k: 'season', t: mediaType, i: String(meta.id), s: season });
    const episodes = videos.filter((v: any) => v.season === season);

    const primary = byNumber?.[season] || meta.poster || undefined;
    if (primary) rememberImages(serverId, id, { primary, backdrop: meta.background || undefined });

    return {
      Name: season === 0 ? 'Specials' : `Season ${season}`,
      SortName: season === 0 ? 'specials' : `season ${String(season).padStart(3, '0')}`,
      Id: id,
      ServerId: serverId,
      Etag: id,
      Type: 'Season',
      MediaType: 'Unknown',
      IsFolder: true,
      ParentId: seriesId,
      SeriesId: seriesId,
      SeriesName: meta.name,
      IndexNumber: season,
      DateCreated: EPOCH_DATE,
      ChildCount: episodes.length,
      RecursiveItemCount: episodes.length,
      UserData: { ...EMPTY_USER_DATA, Key: id, ItemId: id },
      ImageTags: primary ? { Primary: imageTag(primary) } : {},
      BackdropImageTags: [],
      ImageBlurHashes: {},
      ...art,
      LocationType: 'FileSystem',
      PrimaryImageAspectRatio: 0.6666666666666666,
      CanDelete: false,
      CanDownload: false,
    };
  });
}

export async function seasonAnimeEntry(tvdb: number, season: number): Promise<Record<string, string> | null> {
  if (!tvdb || !(season > 0)) return null;
  const { resolveAnidbEpisodeFromTvdbEpisode } = require('../anime-list-mapper');
  const { getMappingByAnidbId } = require('../id-mapper');
  const anidb = (await resolveAnidbEpisodeFromTvdbEpisode(tvdb, season, 1).catch(() => null))?.anidbId;
  if (!anidb) return null;
  const mapping = getMappingByAnidbId(anidb) ?? {};
  const ids: Record<string, string> = { AniDB: String(anidb) };
  if (mapping.mal_id) ids.MyAnimeList = String(mapping.mal_id);
  if (mapping.anilist_id) ids.AniList = String(mapping.anilist_id);
  if (mapping.kitsu_id) ids.Kitsu = String(mapping.kitsu_id);
  return ids;
}

export async function withSeasonAnimeIds(meta: any, seasons: any[]): Promise<any[]> {
  const tvdb = Number(meta?._tvdbId);
  if (!tvdb || PER_ENTRY_ANIME.test(String(meta?.id ?? ''))) return seasons;
  await Promise.all(seasons.map(async (season) => {
    const ids = await seasonAnimeEntry(tvdb, season.IndexNumber);
    if (!ids) return;
    season.ProviderIds = ids;
    season.ExternalUrls = externalUrls(ids, false);
  }));
  return seasons;
}

export function buildEpisodes(
  meta: any,
  mediaType: string,
  seriesId: string,
  serverId: string,
  season: number | null
): any[] {
  return buildEpisodesOf(meta, episodeVideos(meta, season), mediaType, seriesId, serverId);
}

export function buildEpisodesOf(meta: any, videos: any[], mediaType: string, seriesId: string, serverId: string): any[] {
  const art = parentArt(meta, seriesId, serverId);
  return videos.map((video: any) => buildEpisode(meta, video, mediaType, seriesId, serverId, art));
}

export function episodeVideos(meta: any, season: number | null): any[] {
  const videos = Array.isArray(meta?.videos) ? meta.videos : [];
  return season === null ? videos : videos.filter((v: any) => v.season === season);
}

/** The season and episode an item's id is built from, as buildEpisode spells them. */
function episodeIdentity(meta: any, video: any): { base: string; season: number | null; episode: number } {
  const parsed = parseStremioId(String(video.id ?? ''));
  if (parsed) return { base: parsed.base, season: parsed.season, episode: parsed.episode as number };
  return {
    base: String(meta.id),
    season: Number.isInteger(video.season) ? video.season : null,
    episode: Number(video.episode),
  };
}

/** The video an episode descriptor names, without building the ones it does not. */
export function findEpisodeVideo(meta: any, descriptor: any): any | null {
  for (const video of episodeVideos(meta, null)) {
    const id = episodeIdentity(meta, video);
    if (id.base === descriptor.i && id.season === descriptor.s && id.episode === descriptor.e) return video;
  }
  return null;
}

const sortSeason = (video: any): number => (Number.isInteger(video.season) ? video.season : null) ?? 0;

/** A page of a series' episodes, built without constructing the ones it leaves out. */
export function pageEpisodes(
  meta: any,
  mediaType: string,
  seriesId: string,
  serverId: string,
  season: number | null,
  options: { sortBy: string; descending: boolean; startIndex: number; limit: number }
): { page: any[]; total: number } {
  let wanted = episodeVideos(meta, season);
  if (options.sortBy.includes('IndexNumber')) {
    wanted = [...wanted].sort(
      (a: any, b: any) => (sortSeason(a) - sortSeason(b)) || (Number(a.episode) - Number(b.episode))
    );
    if (options.descending) wanted.reverse();
  }
  const art = parentArt(meta, seriesId, serverId);
  const page = wanted
    .slice(options.startIndex, options.startIndex + options.limit)
    .map((video: any) => buildEpisode(meta, video, mediaType, seriesId, serverId, art));
  return { page, total: wanted.length };
}

export function episodeIdOf(meta: any, video: any, mediaType: string): string {
  const parsed = parseStremioId(String(video.id ?? ''));
  return encodeJellyfinId(
    parsed
      ? { k: 'episode', t: mediaType, i: parsed.base, s: parsed.season, e: parsed.episode as number }
      : {
          k: 'episode',
          t: mediaType,
          i: String(meta.id),
          s: Number.isInteger(video.season) ? video.season : null,
          e: Number(video.episode),
        }
  );
}

export function buildEpisode(
  meta: any,
  video: any,
  mediaType: string,
  seriesId: string,
  serverId: string,
  parentImages?: Record<string, any>
): any {
  const art = parentImages ?? parentArt(meta, seriesId, serverId);
  rememberSeriesRatingIds(seriesId, meta);
  {
    const hasSeason = Number.isInteger(video.season);

    // A video carries its own id, and it is not always built from the series
    // one: a MAL series (mal:52991) publishes kitsu:46474:1 episodes. Identity
    // comes from that id so it rebuilds to what a stream addon was given, while
    // season and episode numbering stay with the video for display.
    const id = episodeIdOf(meta, video, mediaType);
    const parentSeasonId = hasSeason
      ? encodeJellyfinId({ k: 'season', t: mediaType, i: String(meta.id), s: video.season })
      : seriesId;

    if (video.thumbnail) rememberImages(serverId, id, { primary: video.thumbnail });

    const premiere = isoDate(video.released);
    const unaired = viewerReadsExtensions() && viewerMarksUnaired() && (video.available === false || (premiere ? Date.parse(premiere) > Date.now() : false));

    return {
      Name: video.title || `Episode ${video.episode}`,
      SortName: `${String(video.episode).padStart(4, '0')} - ${sortNameFor(video.title || `Episode ${video.episode}`)}`,
      Id: id,
      ServerId: serverId,
      Etag: id,
      Type: 'Episode',
      MediaType: 'Video',
      IsFolder: false,
      ParentId: parentSeasonId,
      SeasonId: hasSeason ? parentSeasonId : null,
      SeriesId: seriesId,
      SeriesName: meta.name,
      OriginalLanguage: originalLanguage(meta),
      ...ratingFields(meta),
      ParentIndexNumber: hasSeason ? video.season : null,
      IndexNumber: Number(video.episode),
      Overview: video.overview || null,
      PremiereDate: premiere,
      DateCreated: premiere || EPOCH_DATE,
      RunTimeTicks: parseRuntimeTicks(video.runtime),
      ProviderIds: {},
      Tags: [(video.isFiller ?? video.filler) === true && 'Filler', video.isMixedFiller === true && 'Mixed Canon/Filler', (video.isRecap ?? video.recap) === true && 'Recap'].filter(Boolean),
      ...(viewerReadsExtensions() ? episodeKindExtension(video) : {}),
      ImageTags: video.thumbnail ? { Primary: imageTag(video.thumbnail) } : {},
      BackdropImageTags: [],
      ImageBlurHashes: {},
      ...art,
      UserData: { ...EMPTY_USER_DATA, Key: id, ItemId: id },
      LocationType: unaired ? 'Virtual' : 'FileSystem',
      PrimaryImageAspectRatio: 1.7777777777777777,
      CanDelete: false,
      CanDownload: !unaired,
      LockedFields: [],
      LockData: false,
      ...(unaired ? {} : { EnableMediaSourceDisplay: true, MediaSources: placeholderSources(id) }),
    };
  }
}
