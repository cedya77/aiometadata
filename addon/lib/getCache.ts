// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { LRUCache } from 'lru-cache';
import { episodeOrdersProfile, readsBySeason, seasonNumberingProfile, withEpisodeOrder } from '../utils/episodeOrder';
import { applyContentRatingProjection, ratingLinkNames, stripRatingLinks } from '../utils/contentRating';
import { applySeasonNumberingProjection, predatesSeasonNumbering } from './seasonNumberingProjection';
import type { MetaHashEntry } from './metaHashStore';
import { originalIdOf } from './collectionBuilder/catalogCopy';
import { upstreamArtModeOf } from '../utils/upstreamArt';
const redis: any = require('./redisClient');
const { loadConfigFromDatabase }: any = require('./configApi');
const consola: any = require('consola');
const crypto: any = require('crypto');
const { isMetricsDisabled }: any = require('./metricsConfig');
const { allowsUnrated, hasAgeRatingCap }: any = require('../utils/ageRating');
const {
  decodeCachePayload,
  decodeCacheText,
  encodeCachePayload,
}: any = require('./cacheCodec');
const { readMetaHash, writeMetaHashReplace, writeMetaHashFill }: any = require('./metaHashStore');
const { readHeldHash, readHeldAlias, readHeldPage, markUnsettled, forgetHeld, forgetAllHeld }: any = require('./metaMemory');
const {
  canonicalizeLinksForCache,
  applyLinksUserScopeProjection,
  discoverManifestFor,
  scopeLinksToManifest,
}: any = require('./linkProjection');
const {
  applyImdbRatingProjection,
  applyImdbRatingProjectionToList,
}: any = require('./imdbRatingProjection');
const { applyAnimeEpisodeDatesProjection }: any = require('./animeEpisodeDates');
const { applyAnimeFillerProjection }: any = require('./animeFillerProjection');
const { applyAddonTrailersProjection }: any = require('./trailerProjection');
const {
  RELEASE_AVAILABILITY_FIELD,
  normalizeMetaReleaseAvailability,
  normalizeReleaseAvailabilityInPayload,
}: any = require('../utils/releaseAvailability');
const {
  normalizeMetaCredits,
  normalizeCreditsInPayload,
}: any = require('../utils/metaCredits');

// The same few profiles are hashed for every component of every meta.
const hashedProfiles = new LRUCache<string, string>({ max: 2000 });

function hashConfig(configObj: any): string {
  const str = typeof configObj === 'string' ? configObj : stableStringify(configObj);
  const held = hashedProfiles.get(str);
  if (held) return held;
  const hash = crypto.createHash('md5').update(str).digest('hex').substring(0, 10);
  hashedProfiles.set(str, hash);
  return hash;
}

const cacheLogger = consola.withTag('Cache');
const globalCacheLogger = consola.withTag('Global-Cache');
const selfHealingLogger = consola.withTag('Self-Healing');
const cacheHealthLogger = consola.withTag('Cache-Health');

function parsePositiveIntEnv(envValue: any, defaultValue: number, minValue: number = 1, maxValue: number = 1000000): number {
  const parsed = Number.parseInt(envValue, 10);
  if (!Number.isFinite(parsed) || parsed < minValue) {
    return defaultValue;
  }
  return Math.min(parsed, maxValue);
}


const { withEpoch, withGlobalEpoch }: any = require('./cacheEpoch');
const { clampTtlToWarmWindow }: any = require('./catalogWarmWindow');
const { endPageTtlSeconds, PARTIAL_LIST_TTL }: any = require('./catalogPagination');
const { clampMetaTtlToAirWindow }: any = require('./metaAirWindow');
const {
  isRefreshAheadEnabled,
  isDueForRefresh,
  mayReplaceOnRefresh,
  runRefreshAhead,
  getRefreshAheadStats,
  resetRefreshAheadStats,
}: any = require('./cacheRefreshAhead');
const { sourceRefetchRequested }: any = require('./cacheSourceRefetch');

function META_TTL() { return parseInt(process.env.META_TTL || String(7 * 24 * 60 * 60), 10); }
function CATALOG_TTL() { return parseInt(process.env.CATALOG_TTL || String(1 * 24 * 60 * 60), 10); }
const JIKAN_API_TTL = 30 * 24 * 60 * 60;
const STATIC_CATALOG_TTL = 30 * 24 * 60 * 60;
function TVDB_API_TTL() { return parsePositiveIntEnv(process.env.TVDB_API_CACHE_TTL, 12 * 60 * 60, 60); }
function TVMAZE_API_TTL() { return parsePositiveIntEnv(process.env.TVMAZE_API_CACHE_TTL, 12 * 60 * 60, 60); }
const MDBLIST_GENRES_TTL = 30 * 24 * 60 * 60;
const STREMTHRU_GENRES_TTL = 7 * 24 * 60 * 60;
const LUMIERE_GENRES_TTL = 30 * 24 * 60 * 60;
function ANILIST_CATALOG_TTL() { return parseInt(process.env.ANILIST_CATALOG_TTL || String(24 * 60 * 60), 10); }
function AWAITING_IMDB_TTL() { return parsePositiveIntEnv(process.env.ANIME_LIST_UPDATE_INTERVAL_HOURS, 24) * 60 * 60; }


const ERROR_TTL_STRATEGIES: Record<string, number> = {
  EMPTY_RESULT: 60,
  RATE_LIMITED: 15 * 60,
  TEMPORARY_ERROR: 2 * 60,
  PERMANENT_ERROR: 30 * 60,
  NOT_FOUND: 60 * 60,
  CACHE_CORRUPTED: 1 * 60,
};

const cacheHealth: any = {
  hits: 0,
  misses: 0,
  errors: 0,
  cachedErrors: 0,
  corruptedEntries: 0,
  coldStoreHits: 0,
  coldStoreMisses: 0,
  coldStoreComponents: 0,
  lastHealthCheck: Date.now(),
  errorCounts: {},
  keyAccessCounts: new Map(),
};

const SELF_HEALING_CONFIG = {
  get enabled() { return process.env.ENABLE_SELF_HEALING !== 'false'; },
  get maxRetries() { return parsePositiveIntEnv(process.env.CACHE_MAX_RETRIES, 2); },
  get retryDelay() { return parsePositiveIntEnv(process.env.CACHE_RETRY_DELAY, 1000); },
  get healthCheckInterval() { return parsePositiveIntEnv(process.env.CACHE_HEALTH_CHECK_INTERVAL, 300000); },
  get corruptedEntryThreshold() { return parsePositiveIntEnv(process.env.CACHE_CORRUPTED_THRESHOLD, 10); },
};

function MAX_TRACKED_KEYS() { return parsePositiveIntEnv(process.env.MAX_TRACKED_KEYS, 30000, 100); }
function KEYS_TO_KEEP_AFTER_PRUNE() {
  return Math.min(
    parsePositiveIntEnv(process.env.KEYS_TO_KEEP_AFTER_PRUNE, 6000, 10),
    Math.max(1, MAX_TRACKED_KEYS() - 1)
  );
}

const inFlightRequests = new Map();
const cacheValidator: any = require('./cacheValidator');

async function singleFlight(key: string, factory: () => Promise<any>, cloneResult: (value: any) => any = value => value): Promise<any> {
  let promise = inFlightRequests.get(key);
  if (!promise) {
    promise = Promise.resolve()
      .then(factory)
      .finally(() => {
        if (inFlightRequests.get(key) === promise) {
          inFlightRequests.delete(key);
        }
      });
    inFlightRequests.set(key, promise);
  }

  return cloneResult(await promise);
}

function cloneJsonCompatibleResult(value: any): any {
  if (value === null || value === undefined) return value;

  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch (_) {
      // Fall through to JSON cloning, which matches Redis cache serialization.
    }
  }

  return JSON.parse(JSON.stringify(value));
}

async function deleteKeysByPattern(pattern: string, options: any = {}): Promise<number> {
  if (!redis) return 0;
  forgetAllHeld();
  const scanCount = options.scanCount || 1000;
  const batchSize = options.batchSize || 500;
  let cursor = '0';
  let totalDeleted = 0;

  do {
    const res = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', scanCount);
    cursor = res[0];
    const keys = res[1] || [];
    if (keys.length === 0) continue;

    for (let i = 0; i < keys.length; i += batchSize) {
      const chunk = keys.slice(i, i + batchSize);
      const pipeline = redis.pipeline();
      for (const k of chunk) pipeline.del(k);
      await pipeline.exec();
      totalDeleted += chunk.length;
    }
  } while (cursor !== '0');

  forgetAllHeld();
  return totalDeleted;
}

async function scanKeys(pattern: string, cb: (key: string) => Promise<void> | void, options: any = {}): Promise<number> {
  if (!redis) return 0;
  const scanCount = options.scanCount || 1000;
  let cursor = '0';
  let processed = 0;
  do {
    const res = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', scanCount);
    cursor = res[0];
    const keys = res[1] || [];
    for (const k of keys) {
      await cb(k);
      processed++;
    }
  } while (cursor !== '0');
  return processed;
}

function stableStringify(value: any): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(v => stableStringify(v)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

function shortSignature(input: string): string {
  try {
    let hash = 5381;
    for (let i = 0; i < input.length; i++) {
      hash = ((hash << 5) + hash) ^ input.charCodeAt(i);
    }
    return (hash >>> 0).toString(36);
  } catch {
    return 'na';
  }
}

function resolveArtProvider(contentType: string, artType: string, config: any): string {
  const artProviderConfig = config.artProviders?.[contentType];

  if (typeof artProviderConfig === 'string') {
    return artProviderConfig === 'meta'
      ? config.providers?.[contentType] || getDefaultProvider(contentType)
      : artProviderConfig;
  }

  if (artProviderConfig && typeof artProviderConfig === 'object') {
    const provider = artProviderConfig[artType];
    return provider === 'meta'
      ? config.providers?.[contentType] || getDefaultProvider(contentType)
      : provider || getDefaultProvider(contentType);
  }

  return config.providers?.[contentType] || getDefaultProvider(contentType);
}

function getDefaultProvider(contentType: string): string {
  switch (contentType) {
    case 'anime': return 'mal';
    case 'movie': return 'tmdb';
    case 'series': return 'tvdb';
    default: return 'tmdb';
  }
}

function truncateCacheKey(key: string, maxLength: number = 80): string {
  if (key.length <= maxLength) return key;

  const parts = key.split(':');
  if (parts.length >= 4) {
    const version = parts[0];
    const cacheType = parts[1];
    const catalogInfo = parts.slice(2).join(':');

    if (catalogInfo.includes('.') && catalogInfo.includes(':')) {
      const catalogParts = catalogInfo.split(':');
      const catalogProvider = catalogParts[0];
      const catalogType = catalogParts[1];
      const catalogParams = catalogParts.slice(2).join(':');

      const availableLength = maxLength - version.length - cacheType.length - catalogProvider.length - catalogType.length - catalogParams.length - 6;

      if (availableLength > 10) {
        return `${version}:${cacheType}:${catalogProvider}:${catalogType}:${catalogParams.substring(0, availableLength)}...`;
      } else {
        return `${version}:${cacheType}:${catalogProvider}:${catalogType}:...`;
      }
    }
  }

  if (parts.length >= 3) {
    const version = parts[0];
    const cacheType = parts[1];
    const remaining = parts.slice(2).join(':');

    if (remaining.length > maxLength - version.length - cacheType.length - 10) {
      const truncated = remaining.substring(0, maxLength - version.length - cacheType.length - 10);
      return `${version}:${cacheType}:${truncated}...`;
    }
  }

  return key.substring(0, maxLength - 3) + '...';
}

function pruneKeyAccessCounts(): { oldSize: number; newSize: number } | null {
  if (cacheHealth.keyAccessCounts.size <= MAX_TRACKED_KEYS()) {
    return null;
  }

  const oldSize = cacheHealth.keyAccessCounts.size;
  const sorted = Array.from(cacheHealth.keyAccessCounts.entries())
    .sort((a: any, b: any) => b[1] - a[1])
    .slice(0, KEYS_TO_KEEP_AFTER_PRUNE());

  cacheHealth.keyAccessCounts.clear();
  for (const [trackedKey, count] of sorted as [string, number][]) {
    cacheHealth.keyAccessCounts.set(trackedKey, count);
  }

  return { oldSize, newSize: cacheHealth.keyAccessCounts.size };
}

function updateCacheHealth(key: string, type: string, success: boolean = true): void {
  const metricsDisabled = isMetricsDisabled();
  if (!metricsDisabled) {
    cacheHealth.keyAccessCounts.set(key, (cacheHealth.keyAccessCounts.get(key) || 0) + 1);
    pruneKeyAccessCounts();
  }

  if (success) {
    if (type === 'hit') {
      cacheHealth.hits++;
      try {
        const requestTracker = require('./requestTracker');
        requestTracker.trackCacheHit().catch(() => {});
      } catch (error: any) {
        // Ignore if requestTracker is not available
      }
    } else if (type === 'miss') {
      cacheHealth.misses++;
      try {
        const requestTracker = require('./requestTracker');
        requestTracker.trackCacheMiss().catch(() => {});
      } catch (error: any) {
        // Ignore if requestTracker is not available
      }
    } else if (type === 'cached-error') {
      cacheHealth.cachedErrors++;
      try {
        const requestTracker = require('./requestTracker');
        requestTracker.trackCacheMiss().catch(() => {});
      } catch (error: any) {
        // Ignore if requestTracker is not available
      }
    }
  } else {
    cacheHealth.errors++;
  }

  const now = Date.now();
  if (now - cacheHealth.lastHealthCheck > SELF_HEALING_CONFIG.healthCheckInterval) {
    logCacheHealth();
    cacheHealth.lastHealthCheck = now;
  }
}

function logCacheHealth(): void {
  if (isMetricsDisabled()) {
    return;
  }

  const total = cacheHealth.hits + cacheHealth.misses;
  const hitRate = total > 0 ? ((cacheHealth.hits / total) * 100).toFixed(2) : '0.00';
  const errorRate = total > 0 ? ((cacheHealth.errors / total) * 100).toFixed(2) : '0.00';

  cacheHealthLogger.info(`Hit Rate: ${hitRate}%, Error Rate: ${errorRate}%, Total: ${total}`);
  cacheHealthLogger.info(`Hits: ${cacheHealth.hits}, Misses: ${cacheHealth.misses}, Errors: ${cacheHealth.errors}, Cached Errors: ${cacheHealth.cachedErrors}`);

  const topKeys = Array.from(cacheHealth.keyAccessCounts.entries())
    .sort((a: any, b: any) => b[1] - a[1])
    .slice(0, 5);

  if (topKeys.length > 0) {
    cacheHealthLogger.info('Most accessed keys:', topKeys.map((entry: any) => `${entry[0]}:${entry[1]}`).join(', '));
  }

  const pruneResult = pruneKeyAccessCounts();
  if (pruneResult) {
    cacheHealthLogger.info(`Pruned keyAccessCounts Map: ${pruneResult.oldSize} -> ${pruneResult.newSize} keys`);
  }
}

async function attemptSelfHealing(key: string, originalError: any): Promise<boolean> {
  if (!SELF_HEALING_CONFIG.enabled) return false;

  try {
    selfHealingLogger.info(`Attempting to repair corrupted cache entry: ${key}`);

    await redis.del(key);
    cacheHealth.corruptedEntries++;

    const errorResult = {
      error: true,
      type: 'CACHE_CORRUPTED',
      message: 'Cache entry was corrupted and removed',
      originalError: originalError.message,
      timestamp: new Date().toISOString()
    };

    await redis.set(key, await encodeCachePayload(errorResult), 'EX', ERROR_TTL_STRATEGIES.CACHE_CORRUPTED);

    selfHealingLogger.success(`Successfully repaired corrupted cache entry: ${key}`);
    return true;
  } catch (error: any) {
    selfHealingLogger.error(`Failed to repair cache entry ${key}:`, error);
    return false;
  }
}

function contentTypeForKey(key: string): string {
  if (key.startsWith('meta')) return 'meta';
  if (key.startsWith('catalog')) return 'catalog';
  if (key.startsWith('search')) return 'search';
  if (key.startsWith('genre')) return 'genre';
  return 'unknown';
}

function wasCachedAtNominalTtl(classifier: any, value: any, key: string): boolean {
  return classifier(value, null, key).ttl === null;
}

function classifyResult(result: any, error: any = null, cacheKey: string | null = null): { type: string; ttl: number | null } {
  if (error) {
    const errorMessage = error.message?.toLowerCase() || '';
    const errorCode = error.status || error.response?.status || error.code;

    if (errorCode === 404 || errorMessage.includes('not found')) {
      return { type: 'NOT_FOUND', ttl: ERROR_TTL_STRATEGIES.NOT_FOUND };
    }
    if (errorCode === 429 || errorMessage.includes('rate limit')) {
      return { type: 'RATE_LIMITED', ttl: ERROR_TTL_STRATEGIES.RATE_LIMITED };
    }
    if (errorCode >= 500 || errorMessage.includes('timeout') || errorMessage.includes('connection')) {
      return { type: 'TEMPORARY_ERROR', ttl: ERROR_TTL_STRATEGIES.TEMPORARY_ERROR };
    }
    return { type: 'PERMANENT_ERROR', ttl: ERROR_TTL_STRATEGIES.PERMANENT_ERROR };
  }

  if (!result) {
    return { type: 'EMPTY_RESULT', ttl: ERROR_TTL_STRATEGIES.EMPTY_RESULT };
  }

  if ((result as any)?.meta?.__degradedFallback) {
    return { type: 'DEGRADED_FALLBACK', ttl: 0 };
  }

  const isExternalApi = cacheKey && (
    cacheKey.includes('tvdb-api:') ||
    cacheKey.includes('tmdb-api:') ||
    cacheKey.includes('tmdb:') ||
    cacheKey.includes('tvmaze-api:') ||
    cacheKey.includes('jikan-api:') ||
    cacheKey.includes('simkl-') ||
    cacheKey.includes('fanart-api:') ||
    cacheKey.includes('anilist-') ||
    cacheKey.includes('anilist_') ||
    cacheKey.includes('kitsu-') ||
    cacheKey.includes('mdblist-') ||
    cacheKey.includes('publicmetadb-api:') ||
    cacheKey.includes('trakt-') ||
    cacheKey.includes('trakt_') ||
    cacheKey.includes('mdblist_') ||
    cacheKey.includes('stremthru-') ||
    cacheKey.includes('cinemeta-') ||
    cacheKey.includes('flixpatrol-') ||
    cacheKey.includes('lumiere-') ||
    cacheKey.includes('movielens-')
  );

  if (isExternalApi) {
    const hasValidData = (() => {
      if (Array.isArray(result)) return result.length > 0;
      if (typeof result === 'string') return result.length > 0;
      if (typeof result === 'number') return true;
      if (typeof result === 'object' && result !== null) {
        const values = Object.values(result);
        if (values.length === 0) return false;
        return values.some((v: any) => {
          if (Array.isArray(v)) return v.length > 0;
          if (typeof v === 'object' && v !== null) return Object.keys(v).length > 0;
          if (typeof v === 'string') return v.length > 0;
          if (typeof v === 'number') return v > 0;
          return false;
        });
      }
      return false;
    })();

    if (hasValidData) {
      return { type: 'SUCCESS', ttl: null };
    } else {
      return { type: 'EMPTY_RESULT', ttl: ERROR_TTL_STRATEGIES.EMPTY_RESULT };
    }
  }

  const hasMetaData = (result.meta && typeof result.meta === 'object' && Object.keys(result.meta).length > 0);
  const hasMetasData = (Array.isArray(result.metas) && result.metas.length > 0);
  const hasArrayData = (Array.isArray(result) && result.length > 0);

  if (hasMetaData || hasMetasData || hasArrayData) {
  return { type: 'SUCCESS', ttl: null };
  }

  return { type: 'EMPTY_RESULT', ttl: ERROR_TTL_STRATEGIES.EMPTY_RESULT };
}

function classifyResultAllowEmpty(result: any, error: any = null, cacheKey: string | null = null): { type: string; ttl: number | null } {
  const base = classifyResult(result, error, cacheKey);
  return base.type === 'EMPTY_RESULT' ? { type: 'SUCCESS', ttl: null } : base;
}

async function cacheWrap(key: string, method: () => Promise<any>, ttl: number, options: any = {}): Promise<any> {
  if (!redis) {
    return method();
  }
  if (!(ttl > 0)) {
    return singleFlight(`uncached:${key}`, method);
  }

  const epochKey = withEpoch(key);
  return singleFlight(epochKey, () => cacheWrapInternal(key, method, ttl, options, epochKey));
}

async function cacheWrapInternal(key: string, method: () => Promise<any>, ttl: number, options: any, versionedKey: string): Promise<any> {
  const {
    enableErrorCaching = false,
    resultClassifier = classifyResult,
    maxRetries = SELF_HEALING_CONFIG.maxRetries,
    onHit,
    refreshAhead = false,
  } = options;

  const wantsRefreshAhead = refreshAhead === true && isRefreshAheadEnabled();

  let retries = 0;

  while (retries <= maxRetries) {
  try {
    const [cached, pttlMs] = wantsRefreshAhead
      ? await Promise.all([redis.getBuffer(versionedKey), redis.pttl(versionedKey)])
      : [await redis.getBuffer(versionedKey), -1];
    if (cached) {
        try {
          const parsed = await decodeCachePayload(cached);

          if (parsed.error && parsed.type === 'TEMPORARY_ERROR') {
            const errorAge = Date.now() - new Date(parsed.timestamp).getTime();
            if (errorAge > ERROR_TTL_STRATEGIES.TEMPORARY_ERROR * 1000) {
              cacheLogger.debug(`[Cache] Retrying expired temporary error for ${versionedKey}`);
              await redis.del(versionedKey);
            } else {
              cacheLogger.debug(`[Cache] Cached error returned for ${versionedKey}`);
              updateCacheHealth(versionedKey, 'cached-error', true);
              return parsed;
            }
          } else if (parsed.error) {
            cacheLogger.debug(`[Cache] Cached error returned for ${versionedKey}`);
            updateCacheHealth(versionedKey, 'cached-error', true);
            return parsed;
          } else {
            cacheLogger.debug(`⚡ [Cache] HIT for ${versionedKey}`);
            if (typeof onHit === 'function') {
              try {
                onHit({ key, versionedKey, value: parsed });
              } catch (hookError: any) {
                cacheLogger.warn(`[Cache] onHit hook failed for ${versionedKey}:`, hookError);
              }
            }
            updateCacheHealth(versionedKey, 'hit', true);

            if (wantsRefreshAhead) {
              try {
                if (isDueForRefresh(pttlMs, ttl) && wasCachedAtNominalTtl(resultClassifier, parsed, key)) {
                  runRefreshAhead(versionedKey, async () => {
                    const fresh = await method();
                    if (fresh === null || fresh === undefined) return false;
                    if (resultClassifier(fresh, null, key).type !== 'SUCCESS') return false;
                    if (!mayReplaceOnRefresh(parsed, fresh)) return false;
                    if (!cacheValidator.validateBeforeCache(fresh, contentTypeForKey(key)).isValid) return false;
                    const written = await redis.set(versionedKey, await encodeCachePayload(fresh), 'EX', ttl, 'XX');
                    return Boolean(written);
                  }, pttlMs).catch(() => {});
                }
              } catch (refreshError: any) {
                cacheLogger.warn(`[Cache] Refresh-ahead check failed for ${versionedKey}:`, refreshError);
              }
            }

            return parsed;
          }
        } catch (parseError: any) {
          cacheLogger.warn(`Corrupted cache entry for ${versionedKey}, attempting self-healing`);
          await attemptSelfHealing(versionedKey, parseError);
        }
    }
  } catch (err: any) {
    cacheLogger.warn(`Failed to read from Redis for key ${versionedKey}:`, err);
      updateCacheHealth(versionedKey, 'error', false);
  }

  try {
    const result = await method();
      updateCacheHealth(versionedKey, 'miss', true);

    if (result !== null && result !== undefined) {
        const contentType = contentTypeForKey(key);
        const validation = cacheValidator.validateBeforeCache(result, contentType);

        if (!validation.isValid) {
          cacheLogger.warn(`Preventing bad data from being cached for ${versionedKey}:`, validation.issues);
          updateCacheHealth(versionedKey, 'error', false);
          throw new Error(`Bad data detected: ${validation.issues.join(', ')}`);
        }

        const classification = resultClassifier(result, null, key);
        const finalTtl = classification.ttl !== null ? classification.ttl : ttl;

        cacheLogger.debug(`[Cache] Classification: ${classification.type}, TTL: ${finalTtl}s`);

        if (finalTtl > 0) {
        if (classification.type !== 'SUCCESS') {
            (classification.type === 'EMPTY_RESULT' ? cacheLogger.debug : cacheLogger.warn)(`Caching ${classification.type} result for ${versionedKey} for ${finalTtl}s`);
        }

        try {
          await redis.set(versionedKey, await encodeCachePayload(result), 'EX', finalTtl);
      } catch (err: any) {
            cacheLogger.warn(`Failed to write to Redis for key ${versionedKey}:`, err);
          updateCacheHealth(versionedKey, 'error', false);
          }
        } else {
          cacheLogger.debug(`[Cache] Skipping cache for ${versionedKey} (TTL: 0)`);
        }
    }
    return result;
  } catch (error: any) {
    if (require('./searchSupersede').isSearchSuperseded(error)) throw error;
    cacheLogger.error(`Method failed for cache key ${versionedKey}:`, error);
      updateCacheHealth(versionedKey, 'error', false);

      if (enableErrorCaching) {
        const classification = resultClassifier(null, error);
        const errorTtl = classification.ttl;

        if (classification.type === 'SKIP_CACHE') {
          cacheLogger.debug(`[Cache] Skipping error cache for ${truncateCacheKey(versionedKey)} as requested by classifier`);
        } else if (errorTtl > 0) {
          try {
            const errorResult = {
              error: true,
              type: classification.type,
              message: error.message,
              timestamp: new Date().toISOString()
            };
            await redis.set(versionedKey, await encodeCachePayload(errorResult), 'EX', errorTtl);
            cacheLogger.warn(`Cached ${classification.type} error for ${versionedKey} for ${errorTtl}s`);
          } catch (err: any) {
              cacheLogger.warn(`Failed to cache error for key ${versionedKey}:`, err);
          }
        }
      }

      if (retries < maxRetries && (error.status >= 500 || error.message?.includes('timeout'))) {
        retries++;
        cacheLogger.debug(`[Cache] Retrying ${versionedKey} (attempt ${retries}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, SELF_HEALING_CONFIG.retryDelay));
        continue;
      }

    throw error;
  }
  }
}

/** What cacheWrapGlobal would return for the key without fetching; null when absent or an error entry. */
async function readGlobalCache(key: string): Promise<any> {
  if (!redis) return null;
  try {
    const cached = await redis.getBuffer(withGlobalEpoch(key));
    if (!cached) return null;
    const parsed = await decodeCachePayload(cached);
    return parsed && !parsed.error ? parsed : null;
  } catch {
    return null;
  }
}

/** Stores a value where readGlobalCache and cacheWrapGlobal will find it, replacing what is there. */
async function writeGlobalCache(key: string, value: any, ttl: number): Promise<void> {
  if (!redis) return;
  try {
    await redis.set(withGlobalEpoch(key), await encodeCachePayload(value), 'EX', ttl);
  } catch (error: any) {
    globalCacheLogger.warn(`Redis SET error for key ${key}: ${error.message}`);
  }
}

async function cacheWrapGlobal(key: string, method: () => Promise<any>, ttl: number, options: any = {}): Promise<any> {
  if (!redis) {
    return method();
  }
  if (!(ttl > 0)) {
    return singleFlight(`uncached:global:${key}`, method);
  }

  const { upstream = false, sourceList = false } = options;
  const epochKey = upstream ? `global:${key}` : withGlobalEpoch(key);
  // A refetch must not join a plain read already in flight, or it returns the
  // cached value it was meant to replace.
  const refetch = sourceList && sourceRefetchRequested();
  const flightKey = refetch ? `refetch:${epochKey}` : options.accept ? `accept:${epochKey}` : epochKey;
  return singleFlight(flightKey, () => cacheWrapGlobalInternal(key, method, ttl, options, epochKey, refetch));
}

async function cacheWrapGlobalInternal(key: string, method: () => Promise<any>, ttl: number, options: any, versionedKey: string, refetch: boolean = false): Promise<any> {
  const { enableErrorCaching = false, resultClassifier = classifyResult, maxRetries = SELF_HEALING_CONFIG.maxRetries, accept } = options;

  let retries = 0;

  while (retries <= maxRetries) {
  try {
    const cached = refetch ? null : await redis.getBuffer(versionedKey);
    if (cached) {
        try {
          const parsed = await decodeCachePayload(cached);

          if (parsed.error && parsed.type === 'TEMPORARY_ERROR') {
            const errorAge = Date.now() - new Date(parsed.timestamp).getTime();
            if (errorAge > ERROR_TTL_STRATEGIES.TEMPORARY_ERROR * 1000) {
              globalCacheLogger.debug(`[Global-Cache] Retrying expired temporary error for ${truncateCacheKey(versionedKey)}`);
              await redis.del(versionedKey);
            } else {
              globalCacheLogger.debug(`[Global-Cache] Cached error returned for ${truncateCacheKey(versionedKey)}`);
              updateCacheHealth(versionedKey, 'cached-error', true);
              return parsed;
            }
          } else if (parsed.error) {
            globalCacheLogger.debug(`[Global-Cache] Cached error returned for ${truncateCacheKey(versionedKey)}`);
            updateCacheHealth(versionedKey, 'cached-error', true);
            return parsed;
          } else if (!accept || accept(parsed)) {
            globalCacheLogger.debug(`⚡ [Global-Cache] HIT for ${truncateCacheKey(versionedKey)}`);
            updateCacheHealth(versionedKey, 'hit', true);
            return parsed;
          } else {
            globalCacheLogger.debug(`[Global-Cache] Refreshing ${truncateCacheKey(versionedKey)} cached in an older shape`);
          }
        } catch (parseError: any) {
          globalCacheLogger.warn(`Corrupted cache entry for ${versionedKey}, attempting self-healing`);
          await attemptSelfHealing(versionedKey, parseError);
        }
    }
  } catch (err: any) {
    globalCacheLogger.warn(`Redis GET error for key ${versionedKey}:`, err.message);
      updateCacheHealth(versionedKey, 'error', false);
  }

  try {
    const result = await method();
      updateCacheHealth(versionedKey, 'miss', true);

      const classification = resultClassifier(result, null, key);
      const finalTtl = classification.ttl !== null ? classification.ttl : ttl;

      if (classification.type === 'SKIP_CACHE') {
        globalCacheLogger.debug(`[Global-Cache] Skipping cache for ${truncateCacheKey(versionedKey)} as requested by classifier`);
        return result;
      }

      if (finalTtl > 0) {
      if (classification.type !== 'SUCCESS') {
        (classification.type === 'EMPTY_RESULT' ? globalCacheLogger.debug : globalCacheLogger.warn)(`Caching ${classification.type} result for ${versionedKey} for ${finalTtl}s`);
    }

    if (result !== null && result !== undefined) {
      try {
        await redis.set(versionedKey, await encodeCachePayload(result), 'EX', finalTtl);
      } catch (err: any) {
        if (!options.returnUnsaved) throw err;
        updateCacheHealth(versionedKey, 'error', false);
        globalCacheLogger.warn(`Redis SET error for key ${versionedKey}:`, err.message);
      }
        }
      } else {
        globalCacheLogger.debug(`[Global-Cache] Skipping cache for ${versionedKey} (TTL: 0)`);
    }
    return result;
  } catch (error: any) {
    if (error?.code === 'TMDB_KEY_MISSING') globalCacheLogger.debug(`Method failed for cache key ${versionedKey}: ${error.message}`);
    else globalCacheLogger.error(`Method failed for cache key ${versionedKey}:`, error);
      updateCacheHealth(versionedKey, 'error', false);

      if (enableErrorCaching) {
        const classification = resultClassifier(null, error);
        const errorTtl = classification.ttl;

        if (classification.type === 'SKIP_CACHE') {
          globalCacheLogger.debug(`[Global-Cache] Skipping error cache for ${truncateCacheKey(versionedKey)} as requested by classifier`);
        } else if (errorTtl > 0) {
          try {
            const errorResult = {
              error: true,
              type: classification.type,
              message: error.message,
              timestamp: new Date().toISOString()
            };
            await redis.set(versionedKey, await encodeCachePayload(errorResult), 'EX', errorTtl);
            globalCacheLogger.warn(`Cached ${classification.type} error for ${versionedKey} for ${errorTtl}s`);
          } catch (err: any) {
            globalCacheLogger.warn(`Failed to cache error for key ${versionedKey}:`, err);
          }
        }
      }

      if (retries < maxRetries && (error.status >= 500 || error.message?.includes('timeout'))) {
        retries++;
        globalCacheLogger.debug(`[Global-Cache] Retrying ${truncateCacheKey(versionedKey)} (attempt ${retries}/${maxRetries})`);
        await new Promise(resolve => setTimeout(resolve, SELF_HEALING_CONFIG.retryDelay));
        continue;
      }

    throw error;
  }
  }
}

function getCatalogContentScope(idOnly: string, catalogType: string, config: any): string {
  const animeProviderPrefixes = ['kitsu.', 'anilist.', 'anidb.'];
  if (animeProviderPrefixes.some(p => idOnly.startsWith(p))) return 'anime';

  if (idOnly.startsWith('mal.')) {
    return config.mal?.useImdbIdForCatalogAndSearch ? (catalogType || 'mixed') : 'anime';
  }

  const simklAnimeCatalogs = ['simkl.trending.anime', 'simkl.calendar.anime'];
  if (simklAnimeCatalogs.includes(idOnly) ||
      idOnly.startsWith('simkl.watchlist.anime.') ||
      idOnly.startsWith('simkl.discover.anime.')) {
    return 'anime';
  }

  if (idOnly.startsWith('simkl.list.')) return catalogType === 'anime' ? 'anime' : (catalogType || 'mixed');
  if (idOnly === 'simkl.calendar') return 'mixed';
  if (idOnly === 'simkl.upnext.anime') return 'anime';
  // Mixed, not series: the row can carry anime too, so the anime providers have to
  // reach the config hash or a provider change would serve stale episode numbers.
  if (idOnly === 'simkl.upnext') return 'mixed';
  if (idOnly.startsWith('simkl.watchlist.all.')) return 'mixed';

  if (idOnly === 'mdblist.upnext') return 'series';
  if (['mdblist.watchlist', 'mdblist.favorites', 'mdblist.favorites.anime'].includes(originalIdOf(idOnly))) return 'mixed';

  if (idOnly.startsWith('letterboxd.')) return 'mixed';
  if (idOnly === 'publicmetadb.upnext') return 'series';

  if (catalogType === 'movie') return 'movie';
  if (catalogType === 'series') return 'series';
  return 'mixed';
}

function buildScopedProviderConfig(config: any, contentScope: string): any {
  if (contentScope === 'mixed') {
    return {
      providers: config.providers || {},
      artProviders: config.artProviders || {},
    };
  }

  const providers: any = {};
  const artProviders: any = {};

  if (contentScope === 'anime') {
    providers.anime = config.providers?.anime;
    providers.anime_id_provider = config.providers?.anime_id_provider;
    artProviders.anime = config.artProviders?.anime;
  } else if (contentScope === 'movie') {
    providers.movie = config.providers?.movie;
    artProviders.movie = config.artProviders?.movie;
  } else if (contentScope === 'series') {
    providers.series = config.providers?.series;
    artProviders.series = config.artProviders?.series;
    if (config.providers?.forceAnimeForDetectedImdb) {
      providers.forceAnimeForDetectedImdb = true;
      providers.anime = config.providers?.anime;
      providers.anime_id_provider = config.providers?.anime_id_provider;
      artProviders.anime = config.artProviders?.anime;
    }
  }

  artProviders.englishArtOnly = config.artProviders?.englishArtOnly;
  artProviders.originalLangFallback = config.artProviders?.originalLangFallback;

  return { providers, artProviders };
}

/**
 * With the detection override on, a tmdb or imdb id can still be built by the anime
 * provider, so the anime half of the config decides the result and has to reach the
 * hash. It is left out when the override is off, so those keys stay where they are.
 */
function animeOverrideKeyParts(config: any): any {
  if (!config.providers?.forceAnimeForDetectedImdb) return {};
  return {
    anime: {
      provider: config.providers?.anime || 'mal',
      useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false,
      art: {
        poster: resolveArtProvider('anime', 'poster', config),
        background: resolveArtProvider('anime', 'background', config),
        logo: resolveArtProvider('anime', 'logo', config),
      },
    },
  };
}

const ANIME_ID_PREFIXES = ['mal', 'kitsu', 'anilist', 'anidb'];

/** The only thing a meta's cache profile takes from its id: whether the id names an anime. */
function isAnimeMetaId(metaId: string, type: string | null): boolean {
  return type === 'anime' || ANIME_ID_PREFIXES.includes(metaId.split(':')[0]);
}

function getMetaCacheContext(config: any, metaId: string, type: string | null, useShowPoster: boolean = false): any {
  const [prefix] = metaId.split(':');
  const isAnime = isAnimeMetaId(metaId, type);
  const contentType = isAnime ? 'anime' : type;

  const base = {
    language: config.language || 'en-US',
    contentType: contentType || 'unknown',
  };

  const artLanguagePolicy = {
    englishArtOnly: config.artProviders?.englishArtOnly || false,
    originalLangFallback: config.artProviders?.originalLangFallback || false,
  };

  const context: any = {
    prefix,
    isAnime,
    base,
    artLanguagePolicy,
    metaProvider: null,
    artProvider: {} as any,
    providerOptions: {},
    videoOptions: {},
    animeIdProvider: config.providers?.anime_id_provider || 'imdb',
    useShowPoster,
  };

  if (isAnime) {
    context.metaProvider = config.providers?.anime || 'mal';
    context.artProvider = {
      poster: resolveArtProvider('anime', 'poster', config),
      background: resolveArtProvider('anime', 'background', config),
      logo: resolveArtProvider('anime', 'logo', config),
    };
    context.videoOptions = {
      mal: {
        skipFiller: config.mal?.skipFiller || false,
        skipRecap: config.mal?.skipRecap || false,
        allowEpisodeMarking: config.mal?.allowEpisodeMarking || false,
        useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false,
      },
      ...(context.metaProvider === 'tvdb' ? { tvdbSeasonType: config.tvdbSeasonType || 'default' } : {}),
      ...(context.metaProvider === 'tvdb' && readsBySeason(config.tvdbSeasonType) ? { episodeSource: 'seasons' } : {}),
    };
  } else if (type === 'movie') {
    context.metaProvider = config.providers?.movie || 'tmdb';
    context.artProvider = {
      poster: resolveArtProvider('movie', 'poster', config),
      background: resolveArtProvider('movie', 'background', config),
      logo: resolveArtProvider('movie', 'logo', config),
    };
    context.providerOptions = {
      tmdb: {
        scrapeImdb: config.tmdb?.scrapeImdb || false,
        forceLatinCastNames: config.tmdb?.forceLatinCastNames || false,
      },
      ...animeOverrideKeyParts(config),
    };
  } else if (type === 'series') {
    context.metaProvider = config.providers?.series || 'tvdb';
    context.artProvider = {
      poster: resolveArtProvider('series', 'poster', config),
      background: resolveArtProvider('series', 'background', config),
      logo: resolveArtProvider('series', 'logo', config),
    };
    context.providerOptions = {
      tmdb: {
        scrapeImdb: config.tmdb?.scrapeImdb || false,
        forceLatinCastNames: config.tmdb?.forceLatinCastNames || false,
      },
      forceAnimeForDetectedImdb: config.providers?.forceAnimeForDetectedImdb || false,
      ...animeOverrideKeyParts(config),
    };
    context.videoOptions = {
      tvdbSeasonType: config.tvdbSeasonType || 'default',
      ...(readsBySeason(config.tvdbSeasonType) ? { episodeSource: 'seasons' } : {}),
      forceAnimeForDetectedImdb: config.providers?.forceAnimeForDetectedImdb || false,
      ...(config.providers?.forceAnimeForDetectedImdb
        ? {
            mal: {
              skipFiller: config.mal?.skipFiller || false,
              skipRecap: config.mal?.skipRecap || false,
              allowEpisodeMarking: config.mal?.allowEpisodeMarking || false,
            },
          }
        : {}),
    };
  }

  // A cap named by the install URL changes which providers a meta is built from, so it
  // cannot share a key with the same title built without one. Only set when a URL asks
  // for it, which leaves every existing key where it is.
  if (config._ratingOverride) {
    context.providerOptions = { ...context.providerOptions, ratingOverride: config._ratingOverride };
  }

  return context;
}

function hashProfile(profile: any): string {
  return hashConfig(stableStringify(profile));
}

function getMetaSmartLockContextHash(config: any, metaId: string, type: string | null, includeVideos: boolean, useShowPoster: boolean): string {
  const seasonNumbering = seasonNumberingProfile(config);
  const episodeOrders = episodeOrdersProfile(config);
  const cacheContext = getMetaCacheContext(config, metaId, type, useShowPoster);
  // A show under any id can map to an anime; where the context holds these settings already, its keys stay.
  const { skipFiller, skipRecap, allowEpisodeMarking } = type === 'movie' || cacheContext.videoOptions.mal ? {} as any : config.mal ?? {};
  return hashConfig({
    cacheContext,
    projection: {
      blurThumbs: config.blurThumbs || false,
      displayAgeRating: config.displayAgeRating || false,
      ...(config.animeEpisodeDates && config.animeEpisodeDates !== 'provider' ? { animeEpisodeDates: config.animeEpisodeDates } : {}),
      ...(config.mal?.skipMixedFiller ? { skipMixedFiller: true } : {}),
      ...(skipFiller ? { skipFiller: true } : {}),
      ...(skipRecap ? { skipRecap: true } : {}),
      ...(allowEpisodeMarking ? { allowEpisodeMarking: true } : {}),
      ...(seasonNumbering ? { seasonNumbering } : {}),
      ...(episodeOrders ? { episodeOrders } : {}),
    },
    includeVideos: !!includeVideos,
  });
}

function metaIdentityProfile(ctx: any, config: any): any {
  return {
    ...ctx.base,
    metaProvider: ctx.metaProvider,
    animeIdProvider: ctx.animeIdProvider,
    providerOptions: ctx.providerOptions,
    showMetaProviderAttribution: config.showMetaProviderAttribution || false,
  };
}

/**
 * Components are keyed by the id a meta resolved to, while later reads ask by the
 * id they started from. The alias records that hop.
 *
 * The hash carries idResolution because the anime path leaves
 * useImdbIdForCatalogAndSearch out of the identity profile. The component keys take
 * it only while it is on, so turning it on cannot leave an anime id reading the
 * components written for it off, and every key stored with it off stays where it is.
 */
function buildMetaAliasCacheKey({ config, metaId, type, useShowPoster = false }: { config: any; metaId: string; type: string | null; useShowPoster?: boolean }): string {
  const ctx = getMetaCacheContext(config, metaId, type, useShowPoster);
  const profile = {
    ...metaIdentityProfile(ctx, config),
    idResolution: {
      useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false,
      forceAnimeForDetectedImdb: config.providers?.forceAnimeForDetectedImdb || false,
    },
  };
  return `meta-alias:${hashProfile(profile)}:${metaId}`;
}

type MetaProfileHashes = { common: string; poster: string; background: string; logo: string; videos: string };

// The hashes depend only on the config and the kind of title, so each config
// object works them out once. Configs are replaced, never edited in place.
const metaProfileHashMemo = new WeakMap<object, Map<string, MetaProfileHashes>>();

function metaProfileHashes(config: any, metaId: string, type: string | null, useShowPoster: boolean): MetaProfileHashes {
  const variant = `${JSON.stringify(type)}\u0000${isAnimeMetaId(metaId, type) ? 1 : 0}\u0000${useShowPoster ? 1 : 0}`;
  let byVariant = metaProfileHashMemo.get(config);
  const held = byVariant?.get(variant);
  if (held) return held;
  const hashes = computeMetaProfileHashes(config, metaId, type, useShowPoster);
  if (!byVariant) {
    byVariant = new Map();
    metaProfileHashMemo.set(config, byVariant);
  }
  byVariant.set(variant, hashes);
  return hashes;
}

function buildMetaComponentCacheKeys({ config, metaId, type, useShowPoster = false }: { config: any; metaId: string; type: string | null; useShowPoster?: boolean }): Record<string, string> {
  const hashes = config && typeof config === 'object'
    ? metaProfileHashes(config, metaId, type, useShowPoster)
    : computeMetaProfileHashes(config, metaId, type, useShowPoster);
  return {
    basic: `meta-basic:${hashes.common}:${metaId}`,
    poster: `meta-poster:${hashes.poster}:${metaId}`,
    rawPoster: `meta-raw-poster:${hashes.poster}:${metaId}`,
    background: `meta-background:${hashes.background}:${metaId}`,
    landscapePoster: `meta-landscape-poster:${hashes.background}:${metaId}`,
    logo: `meta-logo:${hashes.logo}:${metaId}`,
    videos: `meta-videos:${hashes.videos}:${metaId}`,
    cast: `meta-cast:${hashes.common}:${metaId}`,
    director: `meta-director:${hashes.common}:${metaId}`,
    writer: `meta-writer:${hashes.common}:${metaId}`,
    links: `meta-links:${hashes.common}:${metaId}`,
    trailers: `meta-trailers:${hashes.common}:${metaId}`,
    extras: `meta-extras:${hashes.common}:${metaId}`,
  };
}

function computeMetaProfileHashes(config: any, metaId: string, type: string | null, useShowPoster: boolean): MetaProfileHashes {
  const ctx = getMetaCacheContext(config, metaId, type, useShowPoster);
  const commonProvider = {
    ...metaIdentityProfile(ctx, config),
    ...(ctx.isAnime && config.mal?.useImdbIdForCatalogAndSearch ? { resolvesToImdb: true } : {}),
    ...(ctx.useShowPoster ? { useShowPosterForUpNext: true } : {}),
  };
  const artCommon = {
    ...ctx.base,
    metaProvider: ctx.metaProvider,
    artLanguagePolicy: ctx.artLanguagePolicy,
    providerOptions: ctx.providerOptions,
  };

  const commonHash = hashProfile(commonProvider);
  const posterHash = hashProfile({
    ...artCommon,
    artProvider: ctx.artProvider.poster,
    useShowPosterForUpNext: !!ctx.useShowPoster,
  });
  const backgroundHash = hashProfile({
    ...artCommon,
    artProvider: ctx.artProvider.background,
  });
  const logoHash = hashProfile({
    ...artCommon,
    artProvider: ctx.artProvider.logo,
  });
  const videosHash = hashProfile({
    ...commonProvider,
    videoOptions: ctx.videoOptions,
  });

  return { common: commonHash, poster: posterHash, background: backgroundHash, logo: logoHash, videos: videosHash };
}

// Components whose value depends on more than the identity profile carry their
// own profile hash in the field name, so users who differ only in art (or in
// video options) share one hash and add their own fields to it.
const HASH_SCOPED_COMPONENTS = new Set(['poster', 'rawPoster', 'background', 'landscapePoster', 'logo', 'videos']);

type MetaHashLayout = { key: string; fields: Record<string, { field: string; legacyKey: string }> };

/**
 * A title's components live in one Redis hash per identity profile, so eviction
 * removes the title whole. Each component keeps the key it used to live under
 * as `legacyKey`, which the cold store still addresses rows by. Built on the
 * key builder so the two can never disagree about a hash.
 */
function buildMetaHashLayout({ config, metaId, type, useShowPoster = false }: { config: any; metaId: string; type: string | null; useShowPoster?: boolean }): MetaHashLayout {
  const legacyKeys = buildMetaComponentCacheKeys({ config, metaId, type, useShowPoster });
  const hashOf = (legacyKey: string) => legacyKey.split(':')[1];
  const fields: MetaHashLayout['fields'] = {};
  for (const [name, legacyKey] of Object.entries(legacyKeys)) {
    fields[name] = {
      field: HASH_SCOPED_COMPONENTS.has(name) ? `${name}:${hashOf(legacyKey)}` : name,
      legacyKey,
    };
  }
  return { key: `meta-h:${hashOf(legacyKeys.basic)}:${metaId}`, fields };
}

function publicHost(): string {
  return process.env.HOST_NAME?.startsWith('http')
    ? process.env.HOST_NAME
    : `https://${process.env.HOST_NAME}`;
}

function getBlurProxyPrefix(): string {
  return `${publicHost()}/api/image/blur?url=`;
}

function unwrapBlurThumbnail(thumbnail: string | null | undefined): string | null | undefined {
  if (!thumbnail || typeof thumbnail !== 'string') return thumbnail;
  const marker = '/api/image/blur?url=';
  if (!thumbnail.includes(marker)) return thumbnail;
  return decodeURIComponent(thumbnail.split(marker)[1] || '');
}

function canonicalizeVideosForCache(videos: any[]): any[] {
  if (!Array.isArray(videos)) return videos;
  return videos.map(video => ({
    ...video,
    thumbnail: unwrapBlurThumbnail(video.thumbnail),
  }));
}

function applyBlurThumbProjection(meta: any, config: any): any {
  if (!meta?.videos || !Array.isArray(meta.videos)) return meta;
  const shouldBlur = !!config.blurThumbs;
  const blurPrefix = getBlurProxyPrefix();
  const missingThumbnail = `${publicHost()}/missing_thumbnail.png`;
  meta.videos = meta.videos.map((video: any) => {
    const rawThumbnail = unwrapBlurThumbnail(video.thumbnail) || missingThumbnail;
    if (!shouldBlur || !rawThumbnail || rawThumbnail.endsWith('/missing_thumbnail.png')) {
      return { ...video, thumbnail: rawThumbnail };
    }
    return { ...video, thumbnail: `${blurPrefix}${encodeURIComponent(rawThumbnail)}` };
  });
  return meta;
}

function applyDisplayAgeRatingProjection(meta: any, config: any): any {
  const certification = meta?.app_extras?.certification;
  const displayCert = meta?.app_extras?.certificationLocal || certification;
  if (!displayCert) return meta;
  const links = Array.isArray(meta.links) ? stripRatingLinks(meta.links, meta.app_extras) : [];
  if (config.displayAgeRating) {
    const imdbId = meta.id?.match(/^tt\d+/)?.[0] || meta.imdb_id || meta._imdbId;
    const tmdbPath = meta.type === 'series' ? 'tv' : 'movie';
    const url = imdbId
      ? `https://www.imdb.com/title/${imdbId}/parentalguide/`
      : `https://www.themoviedb.org/${tmdbPath}/${meta.id}`;
    meta.links = [{ name: displayCert, category: 'Genres', url }, ...links];
  } else if (Array.isArray(meta.links)) {
    meta.links = links;
  }
  return meta;
}

// cacheWrap hands concurrent callers of one key the same payload, and the rating
// country is per user, so each caller projects its own copy of the rows.
function projectRatingsInPayload(result: any, config: any, includeRatingLink: boolean): any {
  if (!Array.isArray(result?.metas) || result.metas.length === 0) return result;
  const manifest = discoverManifestFor(config.addonIdentifier || config.userUUID);
  const metas = result.metas.map((meta: any) => {
    if (!meta || typeof meta !== 'object') return meta;
    const own = meta.app_extras && typeof meta.app_extras === 'object'
      ? { ...meta, app_extras: { ...meta.app_extras } }
      : { ...meta };
    applyCastCountProjection(own, config);
    if (Array.isArray(own.links)) own.links = scopeLinksToManifest(own.links, manifest);
    if (Array.isArray(own.videos)) applyBlurThumbProjection(own, config);
    applyContentRatingProjection(own, config);
    return includeRatingLink || hasRatingLink(own) ? applyDisplayAgeRatingProjection(own, config) : own;
  });
  return { ...result, metas };
}

// A row built from a full meta already carries the building user's rating link.
function hasRatingLink(meta: any): boolean {
  if (!Array.isArray(meta?.links)) return false;
  const names = ratingLinkNames(meta.app_extras);
  return meta.links.some((link: any) => link?.category === 'Genres' && names.has(link?.name));
}

function getConfiguredCastCount(config: any): number | null {
  if (config.castCount === undefined || config.castCount === null) return null;
  const count = Number(config.castCount);
  if (!Number.isFinite(count) || count < 0) return null;
  return Math.floor(count);
}

function applyCastCountProjection(meta: any, config: any): any {
  const castCount = getConfiguredCastCount(config);
  if (castCount === null) return meta;

  if (Array.isArray(meta?.app_extras?.cast)) {
    meta.app_extras.cast = meta.app_extras.cast.slice(0, castCount);
  }

  if (Array.isArray(meta?.links)) {
    const castLinks = meta.links.filter((l: any) => l.category === 'Cast');
    if (castLinks.length > castCount) {
      const kept = new Set(castLinks.slice(0, castCount));
      meta.links = meta.links.filter((l: any) => l.category !== 'Cast' || kept.has(l));
    }
  }

  if (castCount === 0) {
    if (Object.prototype.hasOwnProperty.call(meta, 'director')) {
      meta.director = Array.isArray(meta.director) ? [] : '';
    }
    if (Object.prototype.hasOwnProperty.call(meta, 'writer')) {
      meta.writer = Array.isArray(meta.writer) ? [] : '';
    }
    if (Object.prototype.hasOwnProperty.call(meta, 'writers')) {
      meta.writers = Array.isArray(meta.writers) ? [] : '';
    }
    if (meta.app_extras && Array.isArray(meta.app_extras.directors)) {
      meta.app_extras.directors = [];
    }
    if (meta.app_extras && Array.isArray(meta.app_extras.director)) {
      meta.app_extras.director = [];
    }
    if (meta.app_extras && Array.isArray(meta.app_extras.writers)) {
      meta.app_extras.writers = [];
    }
    if (Array.isArray(meta?.links)) {
      meta.links = meta.links.filter((l: any) => l.category !== 'Directors' && l.category !== 'Writers' && l.category !== 'Executive Producers');
    }
  }

  return meta;
}

/**
 * Clients play a trailer from trailerStreams, and the field is a restatement of
 * trailers, so it is derived here rather than stored. That keeps the two from
 * drifting and keeps the cached component's shape unchanged.
 */
function applyTrailerStreamsProjection(meta: any): any {
  if (!Array.isArray(meta?.trailers) || meta.trailers.length === 0) return meta;
  if (Array.isArray(meta.trailerStreams) && meta.trailerStreams.length > 0) return meta;
  meta.trailerStreams = meta.trailers
    .filter((trailer: any) => trailer?.source)
    .map((trailer: any) => ({ title: trailer.name || 'Trailer', ytId: trailer.source }));
  return meta;
}

async function projectMetaForUser(meta: any, config: any, opts: { addonTrailers?: boolean } = {}): Promise<any> {
  if (!meta) return meta;
  normalizeMetaCredits(meta);
  applyTrailerStreamsProjection(meta);
  if (opts.addonTrailers !== false) await applyAddonTrailersProjection(meta, config);
  applyCastCountProjection(meta, config);
  applySeasonNumberingProjection(meta, config);
  applyBlurThumbProjection(meta, config);
  applyContentRatingProjection(meta, config);
  applyDisplayAgeRatingProjection(meta, config);
  applyLinksUserScopeProjection(meta, config);
  await applyImdbRatingProjection(meta);
  await applyAnimeEpisodeDatesProjection(meta, config);
  await applyAnimeFillerProjection(meta, config);
  stripVideoInternals(meta);
  return meta;
}

function stripVideoInternals(meta: any): void {
  if (!Array.isArray(meta?.videos) || !meta.videos.some((video: any) => video?._tvdbEpisodeId != null)) return;
  meta.videos = meta.videos.map(({ _tvdbEpisodeId, ...video }: any) => video);
}

const CATALOG_META_FIELDS = [
  'id',
  'type',
  'name',
  'poster',
  '_rawPosterUrl',
  'posterShape',
  'background',
  'landscapePoster',
  'logo',
  'description',
  'year',
  'releaseInfo',
  'released',
  RELEASE_AVAILABILITY_FIELD,
  'runtime',
  'genres',
  'keywords',
  'cast',
  'director',
  'writer',
  'writers',
  'certification',
  'imdbRating',
  'country',
  'status',
  'isAnime',
  'imdb_id',
  '_imdbId',
  '_tmdbId',
  '_tvdbId',
  '_malId',
  '_kitsuId',
  '_anilistId',
  '_anidbId',
  '_listedAt',
  'slug',
  'links',
  'behaviorHints',
  'trailers',
  'collection',
  'studios',
  'networks',
  '_studioRefs',
];

function projectAppExtrasForCatalogCache(appExtras: any): any {
  if (!appExtras || typeof appExtras !== 'object' || Array.isArray(appExtras)) {
    return undefined;
  }

  const projected: any = {};
  const fields = [
    'certification',
    // The catalog renders this in preference to `certification` when it is set, so
    // dropping it made a cached row fall back to the US rating while the meta page
    // kept showing the user's own. Same title, two answers, on a cache hit only.
    'certificationLocal',
    'certifications',
    'ratings',
    'releaseAvailability',
    'cast',
    'directors',
    'director',
    'writers',
    'writer',
    'producers',
  ];

  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(appExtras, field)) {
      projected[field] = appExtras[field];
    }
  }
  // Projected per user on read whenever the map is here.
  if (projected.certifications) delete projected.certificationLocal;

  return Object.keys(projected).length > 0 ? projected : undefined;
}

function projectMetaForCatalogCache(meta: any): any {
  if (!meta || typeof meta !== 'object') return meta;

  const projected: any = {};
  for (const field of CATALOG_META_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(meta, field) && meta[field] !== undefined) {
      projected[field] = meta[field];
    }
  }

  const appExtras = projectAppExtrasForCatalogCache(meta.app_extras);
  if (appExtras) {
    projected.app_extras = appExtras;
  }

  return projected;
}

function projectCatalogPayloadForCache(payload: any): any {
  if (!payload || typeof payload !== 'object') return payload;
  if (!Array.isArray(payload.metas)) return payload;

  normalizeReleaseAvailabilityInPayload(payload);

  return {
    ...payload,
    metas: payload.metas.map(projectMetaForCatalogCache),
  };
}

function projectAppExtrasForComponentCache(appExtras: any): any {
  if (!appExtras || typeof appExtras !== 'object' || Array.isArray(appExtras)) {
    return appExtras;
  }

  const { cast, directors, writers, ...extras } = appExtras;

  for (const key of Object.keys(extras)) {
    const v = extras[key];
    if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) {
      delete extras[key];
    }
  }

  return Object.keys(extras).length > 0 ? extras : null;
}

async function resolveConfigForCache(userUUID: string, options: any = {}): Promise<any> {
  if (options?.config) {
    if (userUUID && !options.config.userUUID) {
      options.config.userUUID = userUUID;
    }
    return options.config;
  }

  const config = await loadConfigFromDatabase(userUUID);
  if (config && userUUID) {
    config.userUUID = userUUID;
  }
  if (config && options && typeof options === 'object') {
    options.config = config;
  }
  return config;
}

// Rows that carry episode ids (a linked next episode or a list of them), in the user's season numbering.
const EPISODE_LINK_CATALOGS = new Set(['trakt.upnext', 'trakt.unwatched', 'simkl.upnext', 'simkl.upnext.anime', 'mdblist.upnext', 'publicmetadb.upnext']);

async function cacheWrapCatalog(userUUID: string, catalogKey: string, method: () => Promise<any>, options: any = {}): Promise<any> {
  let config: any;
  try {
    config = await resolveConfigForCache(userUUID, options);
  } catch (error: any) {
    cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
    return { metas: [] };
  }

  if (!config) {
    cacheLogger.warn(`No config found for user ${userUUID}`);
    return { metas: [] };
  }

  const idOnly = catalogKey.split(':')[0];
  const catalogType = catalogKey.split(':')[1];
  const isAuthCatalog = idOnly === 'tmdb.watchlist' || idOnly === 'tmdb.favorites';

  const isAiringTodayCatalog = idOnly === 'tmdb.airing_today';

  const isMALCatalog = idOnly.startsWith('mal.');
  const isMALAnimeProvider = config.providers?.anime === 'mal';
  const isMDBListCatalog = idOnly.startsWith('mdblist.');
  const isTraktCatalog = idOnly.startsWith('trakt.');
  const isLetterboxdCatalog = idOnly.startsWith('letterboxd.');
  const isStreamingCatalog = idOnly.startsWith('streaming.');
  const isTmdbDiscoverCatalog = idOnly.startsWith('tmdb.discover.');
  const isTvdbDiscoverCatalog = idOnly.startsWith('tvdb.discover.');
  const isAniListDiscoverCatalog = idOnly.startsWith('anilist.discover.');
  const isSimklDiscoverCatalog = idOnly.startsWith('simkl.discover.');
  const isMalDiscoverCatalog = idOnly.startsWith('mal.discover.');
  const isDiscoverCatalog = isTmdbDiscoverCatalog || isTvdbDiscoverCatalog || isAniListDiscoverCatalog || isSimklDiscoverCatalog || isMalDiscoverCatalog;
  const isMergedCatalog = idOnly.startsWith('merged.');
  const shouldExcludeLanguageForMAL = isMALCatalog && isMALAnimeProvider;

  const catalogFromConfig = config.catalogs?.find((c: any) => c.id === idOnly && c.type === catalogType);
  const enableRatingPosters = catalogFromConfig?.enableRatingPosters !== false;
  const catalogHideWatchedTrakt = catalogFromConfig?.metadata?.hideWatchedTrakt;

  const contentScope = getCatalogContentScope(idOnly, catalogType, config);
  const scopedProviders = buildScopedProviderConfig(config, contentScope);

  const catalogConfig: any = {
    ...(shouldExcludeLanguageForMAL ? {} : { language: config.language || 'en-US' }),
    ...scopedProviders,
    sfw: config.sfw || false,
    includeAdult: config.includeAdult || false,
    ageRating: config.ageRating || null,
    ...(hasAgeRatingCap(config) ? { allowUnratedContent: allowsUnrated(config) } : {}),
    showMetaProviderAttribution: config.showMetaProviderAttribution || false,
  };

  const isMDBListAccountCatalog = idOnly.startsWith('mdblist.watchlist') || idOnly.startsWith('mdblist.favorites') || idOnly === 'mdblist.upnext' || idOnly.startsWith('mdblist.recommended.');
  if (isMDBListCatalog && isMDBListAccountCatalog) {
    catalogConfig.apiKeys = {
      mdblist: config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || ''
    };
  }

  const traktAuthCatalogs = ['trakt.upnext', 'trakt.unwatched', 'trakt.calendar', 'trakt.watchlist', 'trakt.favorites', 'trakt.recommendations'];
  const isTraktAuthRequired = traktAuthCatalogs.some(prefix => idOnly === prefix || idOnly.startsWith(prefix + '.'))
    || (isTraktCatalog && catalogFromConfig?.metadata?.privacy && catalogFromConfig.metadata.privacy !== 'public');
  if (isTraktCatalog && isTraktAuthRequired) {
    catalogConfig.apiKeys = {
      traktTokenId: config.apiKeys?.traktTokenId || ''
    };
  }

  if (idOnly.startsWith('simkl.watchlist.') || idOnly.startsWith('simkl.upnext') || idOnly.startsWith('simkl.list.')) {
    catalogConfig.apiKeys = {
      simklTokenId: config.apiKeys?.simklTokenId || ''
    };
  }

  const isAniListUserList = idOnly.startsWith('anilist.') && idOnly !== 'anilist.trending' && !isAniListDiscoverCatalog;
  if (isAniListUserList) {
    catalogConfig.apiKeys = {
      anilistTokenId: config.apiKeys?.anilistTokenId || ''
    };
  }

  if (idOnly.startsWith('publicmetadb.')) {
    catalogConfig.apiKeys = {
      publicmetadb: config.apiKeys?.publicmetadb || ''
    };
  }

  if (idOnly.startsWith('mal.userlist.') || idOnly === 'mal.suggestions') {
    catalogConfig.apiKeys = {
      malTokenId: config.apiKeys?.malTokenId || ''
    };
  }

  if (idOnly.startsWith('movielens.')) {
    catalogConfig.apiKeys = {
      movieLensCredId: config.apiKeys?.movieLensCredId || ''
    };
  }

  // Non-anime scopes need it too once the detection override is on, since it then
  // decides the id of every anime the row happens to carry.
  if (isMALCatalog || contentScope === 'anime' || config.providers?.forceAnimeForDetectedImdb) {
    catalogConfig.mal = {
      useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false
    };
  }

  if (isStreamingCatalog) {
    catalogConfig.streaming = config.streaming || [];
  }

  // What a recommendation row contains is decided by the model that wrote it, so
  // the model belongs in the key. Without it, switching provider or model leaves
  // the previous one's picks being served for the rest of the catalog TTL, which
  // reads as the setting having done nothing.
  if (idOnly.startsWith('recommendations.')) {
    const { RECOMMENDATION_EPOCH, pickOrder, voteFloor, showsReasons, reasonLanguage }: any = require('../utils/recommendations/provider');
    const language = reasonLanguage(config);
    catalogConfig.recommendations = {
      epoch: RECOMMENDATION_EPOCH,
      provider: config.recommendations?.provider || '',
      geminiModel: config.recommendations?.gemini_model || '',
      openrouterModel: config.recommendations?.openrouter_model || '',
      hasGemini: !!config.apiKeys?.gemini,
      hasOpenrouter: !!config.apiKeys?.openrouter,
      sources: require('../utils/recommendations/history').resolveSources(config).choice,
      // Every setting that moves the picks has to move the page as well.
      webSearch: config.recommendations?.web_search === true,
      ...(config.recommendations?.web_search_via ? { webSearchVia: config.recommendations.web_search_via } : {}),
      reasoningEffort: config.recommendations?.reasoning_effort || '',
      stalledWeight: config.recommendations?.stalled_weight || '',
      staleAfterDays: config.recommendations?.stale_after_days || '',
      refreshHours: config.recommendations?.refresh_hours || '',
      // Ordering is applied to a built row, so it changes the page but not the
      // picks: the page has to notice, and nothing needs writing again.
      // The resolved values, not the raw settings: the gear sets these per
      // catalog so two rows must not share a page, and a page whose setting is
      // simply unset still has to notice when the default itself moves.
      order: pickOrder(config, idOnly),
      minVotes: voteFloor(config, idOnly),
      ...(showsReasons(config) ? {} : { reasons: false }),
      ...(language ? { reasonLanguage: language } : {}),
    };
  }

  const upstreamArtMode = upstreamArtModeOf(catalogFromConfig?.metadata);
  if (upstreamArtMode !== 'default') {
    catalogConfig.upstreamArt = upstreamArtMode === 'all' ? true : upstreamArtMode;
  }

  if (EPISODE_LINK_CATALOGS.has(idOnly)) {
    const seasonNumbering = seasonNumberingProfile(config);
    if (seasonNumbering) catalogConfig.seasonNumbering = seasonNumbering;
  }

  const catalogConfigString = JSON.stringify(catalogConfig);
  const configHash = hashConfig(catalogConfigString);
  const catalogConfigShown = JSON.stringify(catalogConfig, (field, value) => (field === 'apiKeys' && value && typeof value === 'object' ? Object.keys(value) : value));

  let cacheTTL = CATALOG_TTL();
  let cachingDisabled = false;

  if (isAuthCatalog) {
    cacheTTL = 0;
    cacheLogger.debug(`[Catalog] Not caching auth catalog ${idOnly} (user-specific data changes frequently)`);
  }

  const decadeCatalogs = ['mal.80sDecade', 'mal.90sDecade', 'mal.00sDecade', 'mal.10sDecade'];
  if (decadeCatalogs.includes(idOnly)) {
    cacheTTL = STATIC_CATALOG_TTL;
    cacheLogger.debug(`[Catalog] Using extended cache TTL for decade catalog ${idOnly}: 30 days`);
  }

  // One override chain for every source that lets a catalog carry its own TTL. A
  // catalog with no `cacheTTL` follows CATALOG_TTL, so moving the instance default
  // reaches it; 0 means the caller asked for no caching at all.
  const ttlOverrideSources: Array<{ label: string; matches: boolean; min?: number; floorDefault?: boolean }> = [
    { label: 'MDBList', matches: idOnly.startsWith('mdblist.') },
    { label: 'Trakt', matches: idOnly.startsWith('trakt.') },
    { label: 'MAL user list', matches: idOnly.startsWith('mal.userlist.') || idOnly === 'mal.suggestions' },
    { label: 'Simkl trending', matches: idOnly.startsWith('simkl.trending.') || idOnly.startsWith('simkl.recipe.'), min: 3600, floorDefault: true },
    { label: 'Simkl watchlist', matches: idOnly.startsWith('simkl.watchlist.') || idOnly.startsWith('simkl.upnext') },
    { label: 'Simkl custom list', matches: idOnly.startsWith('simkl.list.'), min: parsePositiveIntEnv(require('./settingsService').getSetting('SIMKL_LIST_MIN_TTL'), 300, 60), floorDefault: true },
    { label: 'Letterboxd', matches: idOnly.startsWith('letterboxd.') },
    { label: 'custom manifest', matches: idOnly.startsWith('custom.') },
    { label: 'AniList', matches: idOnly.startsWith('anilist.') },
    { label: 'PublicMetaDB', matches: idOnly.startsWith('publicmetadb.') },
    { label: 'LumiereDB', matches: idOnly.startsWith('lumiere.') },
    { label: 'SimKL', matches: idOnly.startsWith('simkl.') },
    { label: 'discover', matches: isDiscoverCatalog },
    { label: 'catalog', matches: !isAuthCatalog },
  ];

  // The page and the picks it was built from expire together, so refresh-ahead
  // rewrites both once per interval. Held apart, the shorter of the two decided
  // the cadence: a page on the instance default rebuilt the row roughly twice a
  // day whatever the viewer had chosen, and each rebuild is a model call.
  if (idOnly.startsWith('recommendations.')) {
    const { refreshTtl }: any = require('../utils/recommendations/provider');
    cacheTTL = refreshTtl(config);
  }

  const ttlSource = ttlOverrideSources.find(source => source.matches);
  if (ttlSource) {
    const catCfg = catalogFromConfig || config.catalogs?.find((c: any) => c.id === idOnly);
    const override = Number.isFinite(catCfg?.cacheTTL) && catCfg.cacheTTL >= 0 ? catCfg.cacheTTL : undefined;
    if (override !== undefined) {
      cacheTTL = ttlSource.min ? Math.max(override, ttlSource.min) : override;
      cachingDisabled = cacheTTL === 0;
      cacheLogger.debug(cachingDisabled
        ? `[Catalog] Caching disabled for ${ttlSource.label} catalog ${idOnly}`
        : `[Catalog] Using custom cache TTL for ${ttlSource.label} catalog ${idOnly}: ${cacheTTL}s`);
    } else if (ttlSource.floorDefault && ttlSource.min) {
      cacheTTL = Math.max(cacheTTL, ttlSource.min);
      cacheLogger.debug(`[Catalog] Using cache TTL for ${ttlSource.label} catalog ${idOnly}: ${cacheTTL}s`);
    }
  }

  if (idOnly.startsWith('aiom.watchlist.') || idOnly.startsWith('handpicked.')) {
    cacheTTL = 0;
    cachingDisabled = true;
  }

  if (isMergedCatalog) {
    cacheTTL = 0;
    cacheLogger.debug(`[Catalog] Skipping outer cache for merged catalog ${idOnly} (sources cache internally)`);
  }

  // Rows built from one account's history or picks: equal settings must not share a page.
  const isUserBuiltCatalog = idOnly.includes('stremthru.') || idOnly.startsWith('custom.') || idOnly.startsWith('letterboxd.')
    || idOnly.startsWith('recommendations.');
  const isRecommendationCatalog = idOnly.startsWith('recommendations.');
  const recommendationViewer = isRecommendationCatalog ? require('../utils/recommendations/history').viewerKey(config, userUUID || '') : '';
  const recommendationStamp = isRecommendationCatalog ? await require('../utils/recommendations/refresh').rowStamp(recommendationViewer) : '';

  let key: string;
  if (isAuthCatalog) {
    const sessionId = config.sessionId || '';
    key = `catalog:${sessionId}:${configHash}:${cacheTTL}:${catalogKey}`;
  } else if (isAiringTodayCatalog) {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const today = `${year}-${month}-${day}`;
    key = `catalog:${today}:${configHash}:${cacheTTL}:${catalogKey}`;
  } else if (isRecommendationCatalog) {
    key = `catalog:${recommendationViewer}${recommendationStamp ? `@${recommendationStamp}` : ''}:${configHash}:${cacheTTL}:${catalogKey}`;
  } else if (isUserBuiltCatalog) {
    key = `catalog:${userUUID}:${configHash}:${cacheTTL}:${catalogKey}`;
  } else {
    key = `catalog:${configHash}:${cacheTTL}:${catalogKey}`;
  }

  const isUserScopedCatalog = isAuthCatalog || isUserBuiltCatalog;
  const cacheKeyIdentifier = isAuthCatalog ? (config.sessionId || 'no-session') : (isRecommendationCatalog ? recommendationViewer : (isUserScopedCatalog ? (userUUID || '') : ''));
  const catalogSig = shortSignature(`${cacheKeyIdentifier}|${idOnly}|${configHash}|ttl:${cacheTTL}`);
  cacheLogger.debug(`[Catalog] Key detail (${idOnly}) [sig:${catalogSig}] scope:${contentScope} userScoped:${isUserScopedCatalog} ttl:${cacheTTL}s catalogConfig:${catalogConfigShown} catalogKey:${catalogKey}`);

  if (isMDBListCatalog) {
    options = {
      ...options,
      resultClassifier: (result: any, error: any, cacheKey: string) => {
        if (error) return classifyResult(result, error, cacheKey);
        const hasData = Array.isArray(result?.metas) && result.metas.length > 0;
        if (!hasData) return { type: 'SKIP_CACHE', ttl: 0 };
        return { type: 'SUCCESS', ttl: null };
      },
    };
  }
  if (idOnly.startsWith('movielens.')) {
    // All MovieLens pages (lists included) may be cached empty at the normal TTL.
    options = { ...options, resultClassifier: classifyResultAllowEmpty };
  }
  const existingOnHit = options.onHit;
  options = {
    ...options,
    refreshAhead: !isAiringTodayCatalog,
    onHit: (hit: any) => {
      if (typeof existingOnHit === 'function') {
        existingOnHit(hit);
      }
      cacheLogger.debug(`[Catalog] HIT detail (${idOnly}) [sig:${catalogSig}] catalogConfig:${catalogConfigShown} catalogKey:${catalogKey}`);
    },
  };
  // The key keeps the configured TTL so it stays stable across runs; only the
  // lifetime written to Redis is held inside the warm window.
  const writeTTL = cachingDisabled ? cacheTTL : await clampTtlToWarmWindow(userUUID, cacheTTL);
  if (writeTTL !== cacheTTL) {
    cacheLogger.debug(`[Catalog] Holding ${idOnly} to ${writeTTL}s so it lapses before the next warm run (configured ${cacheTTL}s)`);
  }
  const classifyPage = options.resultClassifier || classifyResult;
  const endTtl = Math.min(writeTTL, endPageTtlSeconds());
  options = {
    ...options,
    resultClassifier: (result: any, error: any, cacheKey: string) => {
      if (!error && result?.endOfList === true && Array.isArray(result.metas) && result.metas.length === 0) {
        return { type: 'EMPTY_RESULT', ttl: endTtl };
      }
      if (!error && result?.partial === true) return { type: 'PARTIAL_LIST', ttl: Math.min(writeTTL, PARTIAL_LIST_TTL) };
      return classifyPage(result, error, cacheKey);
    },
  };

  const result = cachingDisabled
    ? normalizeReleaseAvailabilityInPayload(await method())
    : await cacheWrap(key, async () => {
        return normalizeReleaseAvailabilityInPayload(await method());
      }, writeTTL, options);
  normalizeReleaseAvailabilityInPayload(result);
  normalizeCreditsInPayload(result);

  const projected = projectRatingsInPayload(result, config, true);
  if (projected && typeof projected === 'object') delete projected.endOfList;

  await applyImdbRatingProjectionToList(projected?.metas);

  return projected;
  }

async function cacheWrapSearch(userUUID: string, searchKey: string, method: () => Promise<any>, searchEngine: string | null = null, options: any = {}): Promise<any> {
  let config: any;
  try {
    config = await resolveConfigForCache(userUUID, options);
  } catch (error: any) {
    cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
    return { metas: [] };
  }

  if (!config) {
    cacheLogger.warn(`No config found for user ${userUUID}`);
    return { metas: [] };
  }

  const defaultSearchOrder = [
    'movie',
    'series',
    'tvdb.collections.search',
    'gemini.search',
    'anime_series',
    'anime_movie',
    'people_search_movie',
    'people_search_series',
  ];
  const rawSearchOrder = Array.isArray(config.search?.searchOrder) ? config.search.searchOrder : [];
  const searchOrder = Array.from(new Set([...rawSearchOrder, ...defaultSearchOrder]));

  const searchConfig = {
    language: config.language || 'en-US',
    searchProviders: config.search?.providers || {},
    searchNames: config.search?.searchNames || {},
    providerNames: config.search?.providerNames || {},
    searchOrder,
    engineEnabled: config.search?.engineEnabled || {},
    sfw: config.sfw || false,
    includeAdult: config.includeAdult || false,
    ageRating: config.ageRating || null,
    ...(hasAgeRatingCap(config) ? { allowUnratedContent: allowsUnrated(config) } : {}),
    metaProviders: config.providers || {},
    artProviders: config.artProviders || {},
    blurThumbs: config.blurThumbs || false,
    showPrefix: config.showPrefix || false,
    hideUnreleasedDigitalSearch: config.hideUnreleasedDigitalSearch || false,
    showMetaProviderAttribution: config.showMetaProviderAttribution || false,
    displayAgeRating: config.displayAgeRating || false,
    useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false,
    jikanEnabled: require('./mal').isJikanEnabled(),
    aiProvider: config.search?.ai_provider || 'gemini',
    aiModel: config.search?.ai_model || '',
    aiWebSearch: config.search?.ai_web_search || false,
    aiOpenrouterWebSearch: config.search?.ai_openrouter_web_search !== false,
    // Only a configuration that chose an engine carries it, so every other one keeps the key it had.
    ...(config.search?.ai_web_search_via ? { aiWebSearchVia: config.search.ai_web_search_via } : {}),
  };

  const searchConfigString = JSON.stringify(searchConfig);
  const configHash = hashConfig(searchConfigString);
  const key = `search:${configHash}:${searchKey}`;
  const searchSig = shortSignature(`${configHash}`);
  cacheLogger.debug(`[Search] Key detail [sig:${searchSig}]`);

  const SEARCH_TTL = 12 * 60 * 60;
  // A search that ran without its web search is kept as briefly as a temporary error, so the next one tries the web again.
  const classify = options.resultClassifier || classifyResult;
  const resultClassifier = (result: any, error: any, cacheKey: string | null) => (result?.webSearchFailed && !error
    ? { type: 'WEB_SEARCH_FAILED', ttl: ERROR_TTL_STRATEGIES.TEMPORARY_ERROR }
    : classify(result, error, cacheKey));

  const { joinSearchFlight } = require('./searchSupersede');
  const result = await joinSearchFlight(withEpoch(key), () => cacheWrap(key, async () => {
    return normalizeReleaseAvailabilityInPayload(await method());
  }, SEARCH_TTL, { ...options, resultClassifier }));
  normalizeReleaseAvailabilityInPayload(result);
  const projected = projectRatingsInPayload(result, config, false);
  await applyImdbRatingProjectionToList(projected?.metas);
  return projected;
}

async function cacheWrapMeta(userUUID: string, metaId: string, method: () => Promise<any>, ttl: number = META_TTL(), options: any = {}, type: string | null = null): Promise<any> {
   let config: any;
   try {
     config = await resolveConfigForCache(userUUID, options);
   } catch (error: any) {
     cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
     return { meta: null };
   }

   if (!config) {
     cacheLogger.warn(`No config found for user ${userUUID}`);
     return { meta: null };
   }

   const [prefix, sourceId] = metaId.split(':');
   const metaType = type;

   const metaConfig: any = {
     language: config.language || 'en-US',

     blurThumbs: config.blurThumbs || false,
     showMetaProviderAttribution: config.showMetaProviderAttribution || false,
     displayAgeRating: config.displayAgeRating || false,

     englishArtOnly: config.artProviders?.englishArtOnly || false,
     originalLangFallback: config.artProviders?.originalLangFallback || false,

     timezone: config.timezone || 'UTC',
   };

  const animePrefixes = ['mal', 'kitsu', 'anilist', 'anidb'];
  if (animePrefixes.includes(prefix) || metaType === 'anime') {
     metaConfig.metaProvider = config.providers?.anime || 'mal';
     metaConfig.artProvider = {
       poster: resolveArtProvider('anime', 'poster', config),
       background: resolveArtProvider('anime', 'background', config),
       logo: resolveArtProvider('anime', 'logo', config)
     };
     metaConfig.animeIdProvider = config.providers?.anime_id_provider || 'imdb';
     metaConfig.mal = {
      skipFiller: config.mal?.skipFiller || false,
      useImdbIdForCatalogAndSearch: config.mal?.useImdbIdForCatalogAndSearch || false,
      skipRecap: config.mal?.skipRecap || false,
      allowEpisodeMarking: config.mal?.allowEpisodeMarking || false
    };
   } else if (metaType === 'movie') {
     metaConfig.metaProvider = config.providers?.movie || 'tmdb';
     metaConfig.artProvider = {
       poster: resolveArtProvider('movie', 'poster', config),
       background: resolveArtProvider('movie', 'background', config),
       logo: resolveArtProvider('movie', 'logo', config)
     };
    metaConfig.tmdb = {
     scrapeImdb: config.tmdb?.scrapeImdb || false,
     forceLatinCastNames: config.tmdb?.forceLatinCastNames || false
    };
    if (config.providers?.forceAnimeForDetectedImdb) {
      metaConfig.forceAnimeForDetectedImdb = true;
      metaConfig.animeIdProvider = config.providers?.anime_id_provider || 'imdb';
    }
   } else if (metaType === 'series') {
     metaConfig.metaProvider = config.providers?.series || 'tvdb';
     metaConfig.forceAnimeForDetectedImdb = config.providers?.forceAnimeForDetectedImdb;
     metaConfig.artProvider = {
       poster: resolveArtProvider('series', 'poster', config),
       background: resolveArtProvider('series', 'background', config),
       logo: resolveArtProvider('series', 'logo', config)
     };
     metaConfig.tvdbSeasonType = config.tvdbSeasonType || 'default';
     if (config.providers?.forceAnimeForDetectedImdb) {
       metaConfig.animeIdProvider = config.providers?.anime_id_provider || 'imdb';
     }
   }

  const metaConfigString = stableStringify(metaConfig);
  const cfgHash = hashConfig(metaConfigString);
   const key = `meta:${cfgHash}:${metaId}`;
   const metaSig = shortSignature(`${cfgHash}`);
  cacheLogger.debug(`[Meta] Key detail (${prefix}/${metaType}) [sig:${metaSig}]`);

   const result = await cacheWrap(key, async () => {
     return normalizeReleaseAvailabilityInPayload(await method());
   }, ttl, options);
   normalizeReleaseAvailabilityInPayload(result);
   return result;
}

async function cacheWrapMetaComponents(userUUID: string, metaId: string, method: () => Promise<any>, ttl: number = META_TTL(), options: any = {}, type: string | null = null, useShowPoster: boolean = false): Promise<any> {
   if (!metaId || typeof metaId !== 'string') {
     cacheLogger.warn(`Invalid metaId provided to cacheWrapMetaComponents: ${metaId}`);
     return { meta: null };
   }

   let config: any;
   try {
     config = await resolveConfigForCache(userUUID, options);
   } catch (error: any) {
     cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
     return { meta: null };
   }

   if (!config) {
     cacheLogger.warn(`No config found for user ${userUUID}`);
     return { meta: null };
   }
   const result = await method();
   return writeMetaComponentsWithConfig({
     config,
     metaId,
     result,
     ttl,
     type,
     useShowPoster,
   });
}

async function writeMetaComponentsWithConfig({ config, metaId, result, ttl = META_TTL(), type = null, useShowPoster = false, authoritative = true }: { config: any; metaId: string; result: any; ttl?: number; type?: string | null; useShowPoster?: boolean; authoritative?: boolean }): Promise<any> {
  const meta = result?.meta || result;

  if (!meta || !meta.id || !meta.name || !meta.type) {
    cacheLogger.warn(`No valid meta object returned for ${metaId}`);
    return { meta: null };
  }

  const layout = buildMetaHashLayout({ config: withEpisodeOrder(config, meta._tvdbId), metaId, type, useShowPoster });

  // Its id becomes the IMDb one once a mapping appears, so it must not outlive the next mapping refresh.
  const awaitingImdb = !!meta._awaitingImdb;
  delete meta._awaitingImdb;
  if (awaitingImdb) ttl = Math.min(ttl, AWAITING_IMDB_TTL());

  normalizeMetaReleaseAvailability(meta);

  try {
    const requestTracker = require('./requestTracker');
    requestTracker.captureMetadataFromComponents(metaId, meta, meta.type, config?.language || 'en-US').catch(() => {});
  } catch (error: any) {
    cacheLogger.warn(`Failed to capture metadata for dashboard: ${error.message}`);
  }

  const components: Array<{ name: string; data: any }> = [];

  if (meta.poster) {
    const rawPoster = meta._rawPosterUrl || rawPosterOf(meta.poster);
    components.push({ name: 'poster', data: { poster: rawPoster } });
    components.push({ name: 'rawPoster', data: { _rawPosterUrl: meta._rawPosterUrl } });
  }
  if (meta.background) components.push({ name: 'background', data: { background: meta.background } });
  if (meta.landscapePoster) components.push({ name: 'landscapePoster', data: { landscapePoster: meta.landscapePoster } });
  if (meta.logo) components.push({ name: 'logo', data: { logo: meta.logo } });
  if (meta.videos && Array.isArray(meta.videos) && meta.videos.length > 0) {
    components.push({ name: 'videos', data: { videos: canonicalizeVideosForCache(meta.videos), _metaProvider: meta._metaProvider, _seasonNumbering: 1 } });
  }
  if (meta.app_extras?.cast?.length) components.push({ name: 'cast', data: { cast: meta.app_extras.cast } });
  if (meta.app_extras?.directors?.length) components.push({ name: 'director', data: { directors: meta.app_extras.directors } });
  if (meta.app_extras?.writers?.length) components.push({ name: 'writer', data: { writers: meta.app_extras.writers } });
  if (meta.links && Array.isArray(meta.links) && meta.links.length > 0) {
    components.push({ name: 'links', data: { links: canonicalizeLinksForCache(stripRatingLinks(meta.links, meta.app_extras)) } });
  }
  if (meta.trailers?.length) components.push({ name: 'trailers', data: { trailers: meta.trailers } });
  const extrasForCache = projectAppExtrasForComponentCache(meta.app_extras);
  if (extrasForCache) components.push({ name: 'extras', data: { app_extras: extrasForCache } });

  const basicMeta: any = {
    id: metaId,
    name: meta.name,
    type: meta.type,
    description: meta.description,
    imdb_id: meta.imdb_id,
    _imdbId: meta._imdbId,
    _tmdbId: meta._tmdbId,
    _tvdbId: meta._tvdbId,
    _malId: meta._malId,
    _kitsuId: meta._kitsuId,
    _anilistId: meta._anilistId,
    _anidbId: meta._anidbId,
    slug: meta.slug,
    genres: meta.genres,
    keywords: meta.keywords,
    director: meta.director,
    writer: meta.writer,
    year: meta.year,
    releaseInfo: meta.releaseInfo,
    released: meta.released,
    [RELEASE_AVAILABILITY_FIELD]: meta[RELEASE_AVAILABILITY_FIELD],
    runtime: meta.runtime,
    country: meta.country,
    tagline: meta.tagline,
    studios: meta.studios,
    networks: meta.networks,
    _studioRefs: meta._studioRefs,
    countries: meta.countries,
    airDays: meta.airDays,
    airTime: meta.airTime,
    _originalLanguage: meta._originalLanguage,
    status: meta.status,
    imdbRating: meta.imdbRating,
    behaviorHints: meta.behaviorHints,
    posterShape: meta.posterShape || 'poster',
    _hasPoster: !!meta.poster,
    _hasBackground: !!meta.background,
    _hasLandscapePoster: !!meta.landscapePoster,
    _hasLogo: !!meta.logo,
    _hasVideos: !!(meta.videos && Array.isArray(meta.videos) && meta.videos.length > 0),
    _hasLinks: !!(meta.links && Array.isArray(meta.links) && meta.links.length > 0),
    _metaProvider: meta._metaProvider,
    _providerArt: meta._providerArt || null,
    // What this write stored, so a read can tell a component that was never
    // there from one that went missing.
    _components: components.map(({ name }) => name),
  };
  components.unshift({ name: 'basic', data: basicMeta });

  const entries: MetaHashEntry[] = components.map(({ name, data }) => ({
    name,
    field: layout.fields[name].field,
    legacyKey: layout.fields[name].legacyKey,
    componentData: data,
  }));

  // Only the fields carrying this profile's own hash. The rest are shared with
  // every profile on this identity and lapse on their own TTL.
  const written = new Set(entries.map(({ field }) => field));
  const hdelFields = authoritative
    ? Object.entries(layout.fields)
        .filter(([name]) => HASH_SCOPED_COMPONENTS.has(name))
        .map(([, { field }]) => field)
        .filter((field) => !written.has(field))
    : [];

  const airWindowTtl = clampMetaTtlToAirWindow(meta, ttl);
  if (airWindowTtl !== ttl) {
    cacheLogger.debug(`[Meta] Holding ${metaId} to ${airWindowTtl}s so it lapses after the next episode airs (base ${ttl}s)`);
  }

  const hashKey = withEpoch(layout.key);
  await writeMetaHashReplace({ key: hashKey, entries, ttl: airWindowTtl, hdelFields });

  try {
    const coldStore = require('./metaColdStore');
    if (coldStore.isEnabled() && !awaitingImdb) {
      coldStore.writeThrough(meta, entries.map(({ legacyKey, componentData }) => ({ cacheKey: legacyKey, componentData })));
    }
  } catch (coldErr: any) {
    cacheLogger.warn(`[ColdStore] write-through failed for ${metaId}: ${coldErr?.message}`);
  }

  return { meta: await projectMetaForUser(meta, config, { addonTrailers: authoritative }) };
}

async function readMetaAlias({ config, metaId, type = null, useShowPoster = false }: { config: any; metaId: string; type?: string | null; useShowPoster?: boolean }): Promise<string | null> {
  if (!redis) return null;
  try {
    const key = withEpoch(buildMetaAliasCacheKey({ config, metaId, type, useShowPoster }));
    return await readHeldAlias(key, async () => {
      const aliased = await redis.get(key);
      return typeof aliased === 'string' && aliased ? aliased : null;
    });
  } catch (error: any) {
    cacheLogger.warn(`[Meta] Alias read failed for ${metaId}: ${error?.message}`);
    return null;
  }
}

async function writeMetaAlias({ config, metaId, aliasTo, ttl = META_TTL(), type = null, useShowPoster = false }: { config: any; metaId: string; aliasTo: string; ttl?: number; type?: string | null; useShowPoster?: boolean }): Promise<void> {
  if (!redis || !metaId || !aliasTo || metaId === aliasTo) return;
  const key = withEpoch(buildMetaAliasCacheKey({ config, metaId, type, useShowPoster }));
  try {
    await redis.set(key, aliasTo, 'EX', ttl);
    forgetHeld(key);
  } catch (error: any) {
    cacheLogger.warn(`[Meta] Alias write failed for ${metaId} -> ${aliasTo}: ${error?.message}`);
  }
}

async function reconstructMetaFromComponents(userUUID: string, metaId: string, ttl: number = META_TTL(), options: any = {}, type: string | null = null, includeVideos: boolean = true, useShowPoster: boolean = false): Promise<any> {
   if (!metaId || typeof metaId !== 'string') {
     cacheLogger.warn(`Invalid metaId provided: ${metaId}`);
     return { errorReason: 'invalid metaId' };
   }

   let config: any;
   try {
     config = await resolveConfigForCache(userUUID, options);
  } catch (error: any) {
    cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
    return { errorReason: `load config failed: ${error.message}` };
  }

  if (!config) {
    cacheLogger.warn(`No config found for user ${userUUID}`);
    return { errorReason: 'no config for user' };
  }

  return reconstructMetaFromComponentsWithConfig({
    config,
    metaId,
    type,
    includeVideos,
    useShowPoster,
  });
}

async function readComponentTexts(hashKey: string, fields: string[]): Promise<{ texts: Array<string | null>; basicTtl: number }> {
  return readHeldHash(hashKey, fields, async (wanted: string[]) => {
    const read = await readMetaHash(hashKey, wanted);
    const texts = await Promise.all(read.values.map((value: Buffer | null, index: number) =>
      decodeCacheText(value).catch((error: any) => {
        cacheLogger.warn(`Error decoding component ${wanted[index]} of ${hashKey}:`, error);
        return null;
      })));
    return { texts, basicTtl: read.basicTtl };
  });
}

async function readVideosComponent({ config, metaId, type, useShowPoster, hashKey, basicTtl }: { config: any; metaId: string; type: string | null; useShowPoster: boolean; hashKey: string; basicTtl: number }): Promise<any> {
  const { field, legacyKey } = buildMetaHashLayout({ config, metaId, type, useShowPoster }).fields.videos;
  try {
    const read = await readComponentTexts(hashKey, [field]);
    if (read.texts[0]) return JSON.parse(read.texts[0]);
    const coldStore = require('./metaColdStore');
    if (!coldStore.isEnabled()) return null;
    const hit = (await coldStore.readThrough([legacyKey])).get(legacyKey);
    if (!hit) return null;
    writeMetaHashFill({ key: hashKey, entries: [{ name: 'videos', field, legacyKey, encoded: hit.buffer }], ttl: META_TTL(), basicTtl }).catch(() => {});
    return hit.data;
  } catch (error: any) {
    cacheLogger.warn(`[Reconstruct] Videos read failed for ${metaId}: ${error?.message}`);
    return null;
  }
}

// Components a basic lists must be present. Art is refilled per profile and
// videos follow includeVideos, so both keep their own rules below.
const MANIFEST_COMPONENTS = ['cast', 'director', 'writer', 'links', 'trailers', 'extras'];

async function reconstructMetaFromComponentsWithConfig({ config, metaId, type = null, includeVideos = true, useShowPoster = false, countColdStoreMiss = true, followAlias = true }: { config: any; metaId: string; type?: string | null; includeVideos?: boolean; useShowPoster?: boolean; countColdStoreMiss?: boolean; followAlias?: boolean }): Promise<any> {
  if (!metaId || typeof metaId !== 'string') {
    cacheLogger.warn(`Invalid metaId provided: ${metaId}`);
    return { errorReason: 'invalid metaId' };
  }

  const layout = buildMetaHashLayout({ config, metaId, type, useShowPoster });
  const hashKey = withEpoch(layout.key);
  const componentNames = Object.keys(layout.fields).filter((componentName) => includeVideos || componentName !== 'videos');

  let componentResults: any[] = componentNames.map(componentName => ({ componentName, data: null }));
  let basicTtl = -2;

  try {
    const read = await readComponentTexts(hashKey, componentNames.map((componentName) => layout.fields[componentName].field));
    basicTtl = read.basicTtl;
    componentResults = componentNames.map((componentName: string, index: number) => {
      const text = read.texts[index];
      if (!text) return { componentName, data: null };
      try {
        return { componentName, data: JSON.parse(text) };
      } catch (parseError: any) {
        cacheLogger.warn(`Error parsing component ${componentName}:`, parseError);
        return { componentName, data: null };
      }
    });
  } catch (error: any) {
    cacheLogger.warn(`Error reading meta hash for ${metaId}:`, error);
  }

  if (followAlias && !componentResults.find((result: any) => result.componentName === 'basic')?.data) {
    const aliasedId = await readMetaAlias({ config, metaId, type, useShowPoster });
    if (aliasedId && aliasedId !== metaId) {
      return reconstructMetaFromComponentsWithConfig({
        config,
        metaId: aliasedId,
        type,
        includeVideos,
        useShowPoster,
        countColdStoreMiss,
        followAlias: false,
      });
    }
  }

  try {
    const coldStore = require('./metaColdStore');
    if (coldStore.isEnabled()) {
      const basicRead = componentResults.find((result: any) => result.componentName === 'basic')?.data;
      const written = Array.isArray(basicRead?._components) ? new Set(['basic', ...basicRead._components]) : null;
      const missing = componentResults.filter((result: any) => result.data === null && (!written || written.has(result.componentName)));
      if (missing.length > 0) {
        const found = await coldStore.readThrough(missing.map((result: any) => layout.fields[result.componentName].legacyKey));
        if (found.size > 0) {
          const rehydrate: MetaHashEntry[] = [];
          for (const result of missing) {
            const { field, legacyKey } = layout.fields[result.componentName];
            const hit = found.get(legacyKey);
            if (!hit) continue;
            result.data = hit.data;
            rehydrate.push({ name: result.componentName, field, legacyKey, encoded: hit.buffer });
          }
          writeMetaHashFill({ key: hashKey, entries: rehydrate, ttl: META_TTL(), basicTtl }).catch(() => {});
          // A basic brought back is rewritten at META_TTL, so art filled below may live as long.
          if (rehydrate.some(({ field }) => field === 'basic')) basicTtl = META_TTL();
          cacheHealth.coldStoreHits += 1;
          cacheHealth.coldStoreComponents += found.size;
        } else if (countColdStoreMiss) {
          cacheHealth.coldStoreMisses += 1;
        }
      }
    }
  } catch (coldErr: any) {
    cacheLogger.warn(`[ColdStore] read-through failed for ${metaId}: ${coldErr?.message}`);
  }

  const availableComponents = componentResults.filter((result: any) => result.data !== null);
  const basicComponent = availableComponents.find((c: any) => c.componentName === 'basic');

  // Every read needs basic, and nothing written for this profile outlives it,
  // so without it there is nothing to reconstruct here.
  if (!basicComponent) {
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'no cached components' };
  }

  const reconstructedMeta: any = {};
  const bd = basicComponent.data;

  if (bd._metaProvider === 'kitsu' && bd.name === 'Unknown') {
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'saved without a title' };
  }

  const ordered = includeVideos ? withEpisodeOrder(config, bd._tvdbId) : config;
  if (ordered !== config) {
    const videos = await readVideosComponent({ config: ordered, metaId, type, useShowPoster, hashKey, basicTtl });
    const index = availableComponents.findIndex((c: any) => c.componentName === 'videos');
    if (index >= 0) availableComponents.splice(index, 1);
    if (videos) availableComponents.push({ componentName: 'videos', data: videos });
  }
  if (includeVideos && predatesSeasonNumbering(bd, availableComponents.find((c: any) => c.componentName === 'videos')?.data, config)) {
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'videos predate season numbering' };
  }
  Object.assign(reconstructedMeta, bd);
  delete reconstructedMeta._components;
  reconstructedMeta.posterShape = bd.posterShape;

  const present = (name: string) => availableComponents.some((c: any) => c.componentName === name);
  const missingArt = ART_COMPONENTS.filter(({ name, flag }) => bd[flag] && !present(name)).map(({ name }) => name);
  if (missingArt.length > 0) {
    availableComponents.push(...(await fillArtComponents(config, metaId, bd, missingArt, layout, hashKey, basicTtl)));
    const still = missingArt.find((name) => !present(name));
    if (still) {
      cacheLogger.warn(`[Reconstruct] Integrity failure for ${metaId}: Missing required ${still}.`);
      updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
      return { errorReason: `corrupted: missing ${still}` };
    }
  }

  if (includeVideos && bd._hasVideos && !present('videos')) {
    cacheLogger.warn(`[Reconstruct] Integrity failure for ${metaId}: Missing required videos.`);
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'corrupted: missing videos' };
  }

  if (bd._hasLinks && !present('links')) {
    cacheLogger.warn(`[Reconstruct] Integrity failure for ${metaId}: Missing required links component.`);
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'corrupted: missing links' };
  }

  if (Array.isArray(bd._components)) {
    const lost = MANIFEST_COMPONENTS.find((name) => bd._components.includes(name) && !present(name));
    if (lost) {
      cacheLogger.warn(`[Reconstruct] Integrity failure for ${metaId}: Missing required ${lost}.`);
      updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
      return { errorReason: `corrupted: missing ${lost}` };
    }
  }

  const videosComponentForStamp = availableComponents.find((c: any) => c.componentName === 'videos');
  if (videosComponentForStamp && bd._metaProvider && videosComponentForStamp.data._metaProvider && bd._metaProvider !== videosComponentForStamp.data._metaProvider) {
    cacheLogger.warn(`[Reconstruct] Provider mismatch for ${metaId}: basic=${bd._metaProvider}, videos=${videosComponentForStamp.data._metaProvider}.`);
    updateCacheHealth(`meta:reconstructed:${metaId}`, 'miss', true);
    return { errorReason: 'provider mismatch between basic and videos' };
  }

   availableComponents.forEach(({ componentName, data }: any) => {
     if (componentName === 'basic') return;

     if (componentName === 'poster') {
       reconstructedMeta.poster = data.poster;
     } else if (componentName === 'rawPoster') {
       reconstructedMeta._rawPosterUrl = data._rawPosterUrl;
     } else if (componentName === 'background') {
       reconstructedMeta.background = data.background;
     } else if (componentName === 'landscapePoster') {
       reconstructedMeta.landscapePoster = data.landscapePoster;
     } else if (componentName === 'logo') {
       reconstructedMeta.logo = data.logo;
      } else if (componentName === 'videos' && includeVideos) {
        reconstructedMeta.videos = data.videos;
     } else if (componentName === 'cast') {
       if (!reconstructedMeta.app_extras) reconstructedMeta.app_extras = {};
       reconstructedMeta.app_extras.cast = data.cast;
     } else if (componentName === 'director') {
       if (!reconstructedMeta.app_extras) reconstructedMeta.app_extras = {};
       reconstructedMeta.app_extras.directors = data.directors;
     } else if (componentName === 'writer') {
       if (!reconstructedMeta.app_extras) reconstructedMeta.app_extras = {};
       reconstructedMeta.app_extras.writers = data.writers;
     } else if (componentName === 'links') {
       reconstructedMeta.links = data.links;
     } else if (componentName === 'trailers') {
       if (data.trailers) reconstructedMeta.trailers = data.trailers;
      } else if (componentName === 'extras') {
        if (data.app_extras && typeof data.app_extras === 'object' && !Array.isArray(data.app_extras)) {
          reconstructedMeta.app_extras = {
            ...data.app_extras,
            ...(reconstructedMeta.app_extras || {})
          };
        }
      }
   });

  if (!reconstructedMeta.poster && reconstructedMeta._rawPosterUrl) {
    cacheLogger.debug(`[Reconstruct] Missing poster component for ${metaId}, using _rawPosterUrl as fallback: ${reconstructedMeta._rawPosterUrl?.substring(0, 100)}...`);
    reconstructedMeta.poster = reconstructedMeta._rawPosterUrl;
  }

  if (!reconstructedMeta.id || !reconstructedMeta.name || !reconstructedMeta.type) {
    cacheLogger.warn(`Reconstructed meta missing required fields for ${metaId}`);
    const metaReconstructionKey = `meta:reconstructed:${metaId}`;
    updateCacheHealth(metaReconstructionKey, 'miss', true);
    return { errorReason: 'missing required fields' };
  }

  if (reconstructedMeta.type === 'series' && !includeVideos && !Array.isArray(reconstructedMeta.videos)) {
    reconstructedMeta.videos = [];
  }

  if ((reconstructedMeta.type === 'series') && includeVideos) {
    const videosComponent = availableComponents.find((c: any) => c.componentName === 'videos');
    if (!videosComponent) {
      const metaReconstructionKey = `meta:reconstructed:${metaId}`;
      updateCacheHealth(metaReconstructionKey, 'miss', true);
      return { errorReason: 'required videos component missing' };
    }

    const videos = reconstructedMeta.videos;
    if (!videos || !Array.isArray(videos) || videos.length === 0) {
      const metaReconstructionKey = `meta:reconstructed:${metaId}`;
      updateCacheHealth(metaReconstructionKey, 'miss', true);
      return { errorReason: 'empty videos for series' };
    }
  }

  if (Array.isArray(reconstructedMeta.videos)) {
    const nowMs = Date.now();
    for (const v of reconstructedMeta.videos) {
      if (v && Object.prototype.hasOwnProperty.call(v, 'available') && v.released) {
        const t = v.released instanceof Date ? v.released.getTime() : new Date(v.released).getTime();
        if (Number.isFinite(t)) v.available = t <= nowMs;
      }
    }
  }

  normalizeMetaReleaseAvailability(reconstructedMeta);

  const metaReconstructionKey = `meta:reconstructed:${metaId}`;
  updateCacheHealth(metaReconstructionKey, 'hit', true);

  return { meta: await projectMetaForUser(reconstructedMeta, config, { addonTrailers: includeVideos }) };
}

const CATALOG_VIEW_SKIPPED = new Set([
  'userUUID',
  'addonIdentifier',
  'sessionId',
  'configHash',
  'lastModified',
  'configVersion',
  'catalogs',
  'collections',
  'collectionCatalogs',
  'tags',
  'managerAccounts',
  'search',
  'searchEnabled',
  'recommendations',
  'ai_catalog',
  'timezone',
  'catalogSetupComplete',
  'addonName',
  'showDisabledCatalogs',
  'playbackReporting',
  'jellyfinScrobbling',
  'stremioScrobbling',
  'stremioLibraryWatchlist',
  'stremioScrobblingSince',
  'showRateMeButton',
]);
const CATALOG_VIEW_SKIPPED_KEYS = new Set(['malTokenId', 'anilistTokenId', 'simklTokenId', 'traktTokenId', 'movieLensCredId', 'trakt', 'simkl', 'gemini', 'openrouter']);

function catalogViewSignature(config: any): string {
  const view: any = { enableRatingPosters: config._currentCatalogConfig?.enableRatingPosters ?? null };
  for (const [field, value] of Object.entries(config)) {
    if (CATALOG_VIEW_SKIPPED.has(field) || field.startsWith('_current') || field.startsWith('jellyfin') || field.startsWith('hideWatched') || field.endsWith('WatchTracking')) continue;
    view[field] = field === 'apiKeys' && value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).filter(([name]) => !CATALOG_VIEW_SKIPPED_KEYS.has(name)))
      : value;
  }
  return crypto.createHash('sha256').update(stableStringify(view)).digest('hex').slice(0, 32);
}

async function readCatalogItemsPage(config: any, items: any[], variant: string, build: () => Promise<any[]>): Promise<any[]> {
  const itemsHash = crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 32);
  const metas = await readHeldPage(`${catalogViewSignature(config)}:${variant}:${itemsHash}`, async () => {
    const built = await build();
    for (const meta of built) {
      if (Array.isArray(meta?.links)) meta.links = canonicalizeLinksForCache(meta.links);
    }
    return built;
  });
  for (const meta of metas) applyLinksUserScopeProjection(meta, config);
  return metas;
}

async function cacheWrapMetaSmart(userUUID: string, metaId: string, method: () => Promise<any>, ttl: number = META_TTL(), options: any = {}, type: string | null = null, includeVideos: boolean = true, useShowPoster: boolean = false): Promise<any> {
  cacheLogger.debug(`[Meta] Smart caching for ${metaId} (type:${type}, videos:${includeVideos}, showPoster:${useShowPoster})`);

  if (!metaId || typeof metaId !== 'string') {
    cacheLogger.warn(`Invalid metaId provided to cacheWrapMetaSmart: ${metaId}`);
    return { meta: null };
  }

  let config: any;
  try {
    config = await resolveConfigForCache(userUUID, options);
  } catch (error: any) {
    cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
    return { meta: null };
  }

  if (!config) {
    cacheLogger.warn(`No config found for user ${userUUID}`);
    return { meta: null };
  }

  const reconstructedMeta = await reconstructMetaFromComponentsWithConfig({
    config,
    metaId,
    type,
    includeVideos,
    useShowPoster,
  });

  if (reconstructedMeta && reconstructedMeta.meta) {
    cacheLogger.debug(`[Meta] Component reconstruction successful for ${metaId}`);
    return reconstructedMeta;
  }

  const failureReason = reconstructedMeta && reconstructedMeta.errorReason ? ` (reason: ${reconstructedMeta.errorReason})` : '';
  cacheLogger.debug(`[Meta] Component reconstruction failed for ${metaId}${failureReason}`);
  markUnsettled();

  const lockContextHash = getMetaSmartLockContextHash(config, metaId, type, includeVideos, useShowPoster);
  const lockKey = withEpoch(`meta-smart:${userUUID || 'global'}:${type || 'unknown'}:${lockContextHash}:videos=${includeVideos ? 1 : 0}:showPoster=${useShowPoster ? 1 : 0}:${metaId}`);

  const buildOwn = () => singleFlight(lockKey, async () => {
    const reconstructedAfterWait = await reconstructMetaFromComponentsWithConfig({
      config,
      metaId,
      type,
      includeVideos,
      useShowPoster,
      countColdStoreMiss: false,
    });

    if (reconstructedAfterWait && reconstructedAfterWait.meta) {
      cacheLogger.debug(`[Meta] Component reconstruction successful after wait for ${metaId}`);
      return reconstructedAfterWait;
    }

    const retryReason = reconstructedAfterWait && reconstructedAfterWait.errorReason ? ` (reason: ${reconstructedAfterWait.errorReason})` : '';
    cacheLogger.debug(`[Meta] Generating full meta for ${metaId}${retryReason}`);

    const result = await method();

    if (!result || !result.meta) {
      cacheLogger.debug(`[Meta] Method returned null/empty result for ${metaId}`);
      return { meta: null };
    }

    const meta = result.meta;

    if (meta.__degradedFallback) {
      delete meta.__degradedFallback;
      cacheLogger.warn(`[Meta] Skipping cache for degraded fallback result: ${metaId}`);
      applySeasonNumberingProjection(meta, config);
      applyContentRatingProjection(meta, config);
      applyDisplayAgeRatingProjection(meta, config);
      stripVideoInternals(meta);
      return result;
    }

    let idToCache = meta.id;

    if (!idToCache || typeof idToCache !== 'string') {
      cacheLogger.warn(`Invalid meta.id for caching: ${idToCache}, using original metaId: ${metaId}`);
      idToCache = metaId;
    }

    if(metaId.startsWith('tun_')){
      idToCache = metaId;
    }

    await writeMetaAlias({ config, metaId, aliasTo: idToCache, ttl, type, useShowPoster });
    if (metaId !== idToCache) {
      try {
        require('./requestTracker').captureMetadataFromComponents(metaId, meta, meta.type, config?.language || 'en-US').catch(() => {});
      } catch (error: any) {
        cacheLogger.warn(`Failed to capture metadata for dashboard: ${error.message}`);
      }
    }

    return writeMetaComponentsWithConfig({
      config,
      metaId: idToCache,
      result,
      ttl,
      type,
      useShowPoster,
      authoritative: includeVideos,
    });
  }, cloneJsonCompatibleResult);

  const buildKey = metaBuildKey(config, metaId, type, includeVideos, useShowPoster);
  if (!inFlightRequests.has(buildKey)) return singleFlight(buildKey, buildOwn);
  await singleFlight(buildKey, buildOwn).catch(() => null);

  const afterShared = await reconstructMetaFromComponentsWithConfig({
    config,
    metaId,
    type,
    includeVideos,
    useShowPoster,
    countColdStoreMiss: false,
  });
  if (afterShared && afterShared.meta) {
    cacheLogger.debug(`[Meta] Component reconstruction successful after a shared build for ${metaId}`);
    return afterShared;
  }
  return buildOwn();
}

function metaBuildKey(config: any, metaId: string, type: string | null, includeVideos: boolean, useShowPoster: boolean): string {
  const layout = buildMetaHashLayout({ config, metaId, type, useShowPoster });
  const fields = Object.entries(layout.fields)
    .filter(([name]) => includeVideos || name !== 'videos')
    .map(([, { field }]) => field)
    .sort();
  const identity = [layout.key, buildMetaAliasCacheKey({ config, metaId, type, useShowPoster }), ...fields].join('|');
  const digest = crypto.createHash('sha256').update(identity).digest('hex').slice(0, 32);
  return withEpoch(`meta-build:${type || 'unknown'}:${digest}:videos=${includeVideos ? 1 : 0}:showPoster=${useShowPoster ? 1 : 0}:${metaId}`);
}

/** The upstream image behind a rating-poster or proxy URL, which is what a component stores. */
function rawPosterOf(poster: string): string {
  try {
    const urlObj = new URL(poster);
    if (poster.includes('/poster/') && urlObj.searchParams.has('fallback')) {
      return decodeURIComponent(urlObj.searchParams.get('fallback')!);
    }
    if (urlObj.hostname.includes('top-posters.com') && urlObj.searchParams.has('fallback_url')) {
      return decodeURIComponent(urlObj.searchParams.get('fallback_url')!);
    }
  } catch {
    return poster;
  }
  return poster;
}

const ART_COMPONENTS: Array<{ name: string; flag: string; field: string }> = [
  { name: 'poster', flag: '_hasPoster', field: 'poster' },
  { name: 'background', flag: '_hasBackground', field: 'background' },
  { name: 'landscapePoster', flag: '_hasLandscapePoster', field: 'landscapePosterUrl' },
  { name: 'logo', flag: '_hasLogo', field: 'logo' },
];

// Art is keyed by the user's art profile while the rest of the meta is shared, so
// a new profile finds everything but the art. A basic without provider art is
// left to the rebuild.
async function fillArtComponents(config: any, metaId: string, basic: any, wanted: string[], layout: MetaHashLayout, hashKey: string, basicTtl: number): Promise<any[]> {
  if (!basic._providerArt) return [];

  const { resolveArtworkForProfile } = require('./getMeta');
  const ids = {
    imdbId: basic._imdbId || basic.imdb_id,
    tmdbId: basic._tmdbId,
    tvdbId: basic._tvdbId,
    malId: basic._malId,
    kitsuId: basic._kitsuId,
  };

  let art: any;
  try {
    art = await resolveArtworkForProfile({ type: basic.type, ids, metaProvider: basic._metaProvider, providerArt: basic._providerArt, wanted }, config);
  } catch (error: any) {
    cacheLogger.warn(`[Reconstruct] Art lookup failed for ${metaId}: ${error?.message || error}`);
    return [];
  }

  const filled: any[] = [];
  const entries: MetaHashEntry[] = [];
  for (const { name, field: artField } of ART_COMPONENTS) {
    if (!wanted.includes(name) || !art?.[artField]) continue;
    const value = name === 'poster' ? rawPosterOf(art.poster) : art[artField];
    const data = { [name]: value };
    filled.push({ componentName: name, data });
    entries.push({ name, field: layout.fields[name].field, legacyKey: layout.fields[name].legacyKey, componentData: data });
  }

  if (entries.length) {
    await writeMetaHashFill({ key: hashKey, entries, ttl: META_TTL(), basicTtl });
    cacheLogger.info(`[Reconstruct] Filled ${filled.map((c) => c.componentName).join(', ')} for ${metaId} for this art profile`);
  }
  return filled;
}


function cacheWrapJikanApi(key: string, method: () => Promise<any>, customTTL: number | null = null, options: any = {}): Promise<any> {
  const subkey = key.replace(/\s/g, '-');
  const ttl = customTTL !== null ? customTTL : JIKAN_API_TTL;

  // The key has to be forwarded: without it classifyResult cannot tell this is an
  // external API, and every endpoint returning a bare object reads as empty.
  const jikanResultClassifier = (result: any, error: any = null, cacheKey: string | null = null) => {
    if (error && (error.response?.status === 429 || error.message?.includes('429'))) {
      cacheLogger.debug(`Jikan Cache - Skipping cache for rate limit error: ${key}`);
      return { type: 'SKIP_CACHE', ttl: 0 };
    }

    return classifyResult(result, error, cacheKey);
  };

  // v2 carries the anime rating, which the pre-v2 payloads dropped on the way in.
  return cacheWrapGlobal(`jikan-api:v2:${subkey}`, method, ttl, {
    resultClassifier: jikanResultClassifier,
    ...options,
    upstream: true,
  });
}

function cacheWrapMDBListGenres(genreType: string, method: () => Promise<any>): Promise<any> {
  cacheLogger.debug(`Caching MDBList genres for type: ${genreType}`);
  return cacheWrapGlobal(`mdblist-${genreType}`, method, MDBLIST_GENRES_TTL);
}

function cacheWrapTraktGenres(genreType: string, method: () => Promise<any>): Promise<any> {
  cacheLogger.debug(`Caching Trakt genres for type: ${genreType}`);
  return cacheWrapGlobal(`trakt-genres-${genreType}`, method, MDBLIST_GENRES_TTL, { upstream: true });
}

function cacheWrapLumiereGenres(method: () => Promise<any>): Promise<any> {
  return cacheWrapGlobal('lumiere-genres', method, LUMIERE_GENRES_TTL, { upstream: true });
}

function cacheWrapStremThruGenres(catalogUrl: string, method: () => Promise<any>): Promise<any> {
  const urlKey = Buffer.from(catalogUrl).toString('base64').substring(0, 50);
  cacheLogger.debug(`Caching StremThru genres for catalog ${urlKey}`);
  return cacheWrapGlobal(`stremthru-genres:${urlKey}`, method, STREMTHRU_GENRES_TTL);
}

async function cacheWrapStaticCatalog(userUUID: string, catalogKey: string, method: () => Promise<any>, options: any = {}): Promise<any> {
  let config: any;
  try {
    config = await loadConfigFromDatabase(userUUID);
  } catch (error: any) {
    cacheLogger.warn(`Failed to load config for user ${userUUID}: ${error.message}`);
    return { metas: [] };
  }

  if (!config) {
    cacheLogger.warn(`No config found for user ${userUUID}`);
    return { metas: [] };
  }

  const idOnly = catalogKey.split(':')[0];

  const staticCatalogConfig = {
    language: config.language || 'en-US',

    providers: config.providers || {},
    artProviders: config.artProviders || {},

    sfw: config.sfw || false,
    includeAdult: config.includeAdult || false,
    ageRating: config.ageRating || null,
    ...(hasAgeRatingCap(config) ? { allowUnratedContent: allowsUnrated(config) } : {}),
    showPrefix: config.showPrefix || false,
    showMetaProviderAttribution: config.showMetaProviderAttribution || false,
    displayAgeRating: config.displayAgeRating || false,
    mal: config.mal || {}
  };

  const catalogConfigString = JSON.stringify(staticCatalogConfig);
  const key = `catalog:${catalogConfigString}:${catalogKey}`;

  cacheLogger.debug(`Static catalog cache key (${idOnly}): ${key.substring(0, 120)}...`);

  return cacheWrap(key, method, STATIC_CATALOG_TTL, options);
}

function cacheWrapTvdbApi(key: string, method: () => Promise<any>): Promise<any> {
  const fullKey = `tvdb-api:${key}`;
  const tvdbResultClassifier = (result: any, error: any = null, cacheKey: string | null = null) => {
    const keyForClassify = cacheKey || fullKey;
    if (error) {
      return classifyResult(result, error, keyForClassify);
    }

    if (result === null || result === undefined) {
      cacheLogger.debug(`TVDB Cache - Skipping cache for null result: ${key}`);
      return { type: 'SKIP_CACHE', ttl: 0 };
    }

    return classifyResult(result, error, keyForClassify);
  };

  return cacheWrapGlobal(`tvdb-api:${key}`, method, TVDB_API_TTL(), {
    resultClassifier: tvdbResultClassifier,
    upstream: true
  });
}

function cacheWrapTvmazeApi(key: string, method: () => Promise<any>): Promise<any> {
  const keyForClassify = `tvmaze-api:${key}`;
  const tvmazeResultClassifier = (result: any, error: any = null) => {
    if (error) {
      return classifyResult(result, error, keyForClassify);
    }

    if (result === null || result === undefined) {
      cacheLogger.debug(`TVmaze Cache - Skipping cache for null result: ${key}`);
      return { type: 'SKIP_CACHE', ttl: 0 };
    }

    return classifyResult(result, error, keyForClassify);
  };

  return cacheWrapGlobal(`tvmaze-api:${key}`, method, TVMAZE_API_TTL(), {
    resultClassifier: tvmazeResultClassifier
  });
}

function getCacheHealth(): any {
  const total = cacheHealth.hits + cacheHealth.misses;

  return {
    hits: cacheHealth.hits,
    misses: cacheHealth.misses,
    errors: cacheHealth.errors,
    cachedErrors: cacheHealth.cachedErrors,
    corruptedEntries: cacheHealth.corruptedEntries,
    coldStoreHits: cacheHealth.coldStoreHits,
    coldStoreMisses: cacheHealth.coldStoreMisses,
    coldStoreComponents: cacheHealth.coldStoreComponents,
    refreshAhead: getRefreshAheadStats(),
    hitRate: total > 0 ? ((cacheHealth.hits / total) * 100).toFixed(2) : '0.00',
    errorRate: total > 0 ? ((cacheHealth.errors / total) * 100).toFixed(2) : '0.00',
    totalRequests: total,
    mostAccessedKeys: Array.from(cacheHealth.keyAccessCounts.entries())
      .sort((a: any, b: any) => b[1] - a[1])
      .slice(0, 10)
      .map((entry: any) => ({ key: entry[0], count: entry[1] }))
  };
}

function clearCacheHealth(): void {
  cacheHealth.hits = 0;
  cacheHealth.misses = 0;
  cacheHealth.errors = 0;
  cacheHealth.cachedErrors = 0;
  cacheHealth.corruptedEntries = 0;
  cacheHealth.coldStoreHits = 0;
  cacheHealth.coldStoreMisses = 0;
  cacheHealth.coldStoreComponents = 0;
  resetRefreshAheadStats();
  cacheHealth.errorCounts = {};
  cacheHealth.keyAccessCounts.clear();
  cacheHealthLogger.info('Statistics cleared');
}

async function clearCache(key: string): Promise<number | undefined> {
  if (!redis) {
    cacheLogger.warn('Redis not available, cannot clear cache');
    return;
  }

  try {
    const result = await redis.del(key);
    cacheLogger.info(`Cleared key: ${key} (${result} keys removed)`);
    return result;
  } catch (error: any) {
    cacheLogger.error(`Failed to clear key ${key}:`, error.message);
    throw error;
  }
}

function generateAniListCatalogCacheKey(username: string, listName: string, page: number | 'all', sort: string | null = null, scope: string = ''): string {
  const sortSuffix = sort ? `:${sort}` : '';
  return `anilist-catalog:${username}:${listName}:page${page}${sortSuffix}${scope ? `:${scope}` : ''}`;
}

async function cacheWrapAniListCatalog(username: string, listName: string, page: number | 'all', method: () => Promise<any>, customTTL: number | null = null, options: any = {}, sort: string | null = null, scope: string = ''): Promise<any> {
  const ttl = customTTL !== null ? customTTL : ANILIST_CATALOG_TTL();
  const key = generateAniListCatalogCacheKey(username, listName, page, sort, scope) + (customTTL !== null ? `:ttl:${ttl}` : '');

  cacheLogger.debug(`[AniList] Cache key: ${key}, TTL: ${ttl}s`);

  const classify = options.resultClassifier || classifyResult;
  const resultClassifier = (result: any, error: any, cacheKey: string | null) => {
    const base = classify(result, error, cacheKey);
    return error && base.type !== 'NOT_FOUND'
      ? { type: 'TEMPORARY_ERROR', ttl: ERROR_TTL_STRATEGIES.TEMPORARY_ERROR }
      : base;
  };

  return cacheWrap(key, method, ttl, { ...options, resultClassifier });
}

export {
  readGlobalCache,
  writeGlobalCache,
  redis,
  cacheWrap,
  cacheWrapGlobal,
  classifyResult,
  classifyResultAllowEmpty,
  deleteKeysByPattern,
  scanKeys,
  cacheWrapCatalog,
  cacheWrapSearch,
  cacheWrapJikanApi,
  cacheWrapMDBListGenres,
  cacheWrapTraktGenres,
  cacheWrapLumiereGenres,
  CATALOG_TTL,
  getMetaSmartLockContextHash,
  cacheWrapStremThruGenres,
  cacheWrapStaticCatalog,
  cacheWrapMeta,
  cacheWrapMetaComponents,
  reconstructMetaFromComponents,
  buildMetaHashLayout,
  buildMetaAliasCacheKey,
  projectMetaForCatalogCache,
  projectCatalogPayloadForCache,
  applyDisplayAgeRatingProjection,
  projectRatingsInPayload,
  cacheWrapMetaSmart,
  readCatalogItemsPage,
  getCacheHealth,
  clearCacheHealth,
  clearCache,
  logCacheHealth,
  cacheWrapTvdbApi,
  cacheWrapTvmazeApi,
  cacheWrapAniListCatalog,
  generateAniListCatalogCacheKey,
  stableStringify,
};
module.exports = {
  readGlobalCache,
  writeGlobalCache,
  redis,
  cacheWrap,
  cacheWrapGlobal,
  classifyResult,
  classifyResultAllowEmpty,
  deleteKeysByPattern,
  scanKeys,
  cacheWrapCatalog,
  cacheWrapSearch,
  cacheWrapJikanApi,
  cacheWrapMDBListGenres,
  cacheWrapTraktGenres,
  cacheWrapLumiereGenres,
  CATALOG_TTL,
  getMetaSmartLockContextHash,
  cacheWrapStremThruGenres,
  cacheWrapStaticCatalog,
  cacheWrapMeta,
  cacheWrapMetaComponents,
  reconstructMetaFromComponents,
  buildMetaHashLayout,
  buildMetaAliasCacheKey,
  projectMetaForCatalogCache,
  projectCatalogPayloadForCache,
  applyDisplayAgeRatingProjection,
  projectRatingsInPayload,
  cacheWrapMetaSmart,
  readCatalogItemsPage,
  getCacheHealth,
  clearCacheHealth,
  clearCache,
  logCacheHealth,
  cacheWrapTvdbApi,
  cacheWrapTvmazeApi,
  cacheWrapAniListCatalog,
  generateAniListCatalogCacheKey,
  stableStringify,
  getMemoryStats: () => ({
    inFlightRequests: inFlightRequests.size,
    keyAccessCounts: cacheHealth.keyAccessCounts.size,
  }),
};
