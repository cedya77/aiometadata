// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import { fetch, Agent, ProxyAgent } from 'undici';
import { socksProxyDispatcher } from '../utils/socksProxy';
import { scrapeSingleImdbResultByTitle, getMetaFromImdbIo } from './imdb';
import requestTracker from './requestTracker';
import consola from 'consola';
import { tmdbImageUrl, tmdbLogoSize, tmdbBackdropSize, tmdbPosterSize } from '../utils/tmdbImageSize';
import nameToImdb from "name-to-imdb";
import timingMetrics from './timing-metrics';
import { cacheWrapGlobal, classifyResult, stableStringify } from './getCache';
import {
  normalizeTmdbExternalIdsForCache,
  normalizeTmdbGenreListForCache,
  normalizeTmdbLanguagesForCache,
  normalizeTmdbPrimaryTranslationsForCache,
  normalizeTmdbReleaseDatesForCache,
  normalizeTmdbContentRatingsForCache,
  normalizeTmdbRecommendationsForCache,
  normalizeTmdbPersonSearchForCache,
  normalizeTmdbPersonForCache,
  normalizeTmdbPersonCreditsForCache,

  normalizeTmdbImagesForCache,
  normalizeTmdbSeasonForCache,
  tmdbCacheNormalizers,
} from './tmdbCacheNormalizers.js';
import { LRUCache } from 'lru-cache';
import { envInt } from '../utils/envNumber';
import { UserConfig } from '../types/index';

const TMDB_API_URL = 'https://api.themoviedb.org/3';
const ACCOUNT_DETAILS_CACHE_MAX = 2000;
const ACCOUNT_DETAILS_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const COMMA_LIST_QUERY_PARAMS = new Set([
  'append_to_response',
  'include_image_language',
  'include_video_language',
]);

// HTTP status codes that should NOT be retried
const NON_RETRYABLE_CODES = new Set([400, 401, 403, 404, 422]);

interface TmdbImage {
  iso_639_1: string | null;
  iso_3166_1?: string | null;
  file_path: string;
  vote_average: number;
  width?: number;
  height?: number;
}

/**
 * Selects the best TMDB image by language (O(N) optimized)
 * @param {Array} images - Array of TMDB image objects
 * @param {object} config - The user's configuration object
 * @returns {object|undefined} The best image object, or undefined if none
 */
function selectTmdbImageByLang(images: TmdbImage[] | undefined, config: UserConfig, originalLanguage?: string | null): TmdbImage | undefined {
  if (!Array.isArray(images) || images.length === 0) return undefined;

  const englishArtOnly = (config.artProviders as any)?.englishArtOnly;
  const targetLang = englishArtOnly ? 'en' : (config.language?.split('-')[0]?.toLowerCase() || 'en');

  let best: TmdbImage | null = null;
  let fallbackEn: TmdbImage | null = null;
  let fallbackOriginal: TmdbImage | null = null;
  let fallbackAnyLang: TmdbImage | null = null;
  let fallbackNull: TmdbImage | null = null;

  for (const img of images) {
     const lang = img.iso_639_1;
     if (lang === targetLang) {
         if (!best || (img.vote_average > best.vote_average)) best = img;
     } else if (lang === 'en') {
         if (!fallbackEn || (img.vote_average > fallbackEn.vote_average)) fallbackEn = img;
     } else if (originalLanguage && lang === originalLanguage) {
         if (!fallbackOriginal || (img.vote_average > fallbackOriginal.vote_average)) fallbackOriginal = img;
     } else if (lang === null || lang === 'xx') {
         if (!fallbackNull || (img.vote_average > fallbackNull.vote_average)) fallbackNull = img;
     } else {
         if (!fallbackAnyLang || (img.vote_average > fallbackAnyLang.vote_average)) fallbackAnyLang = img;
     }
  }

  return best || fallbackEn || fallbackOriginal || fallbackAnyLang || fallbackNull || undefined;
}

// TMDB dispatcher configuration
const SOCKS_PROXY_URL = process.env.TMDB_SOCKS_PROXY_URL;
const HTTP_PROXY_URL = process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY;
let dispatcher: any;

if (SOCKS_PROXY_URL) {
  try {
    const proxyUrlObj = new URL(SOCKS_PROXY_URL);
    if (proxyUrlObj.protocol === 'socks5:') {
      dispatcher = socksProxyDispatcher(proxyUrlObj);
      consola.info(`[TMDB] SOCKS proxy is enabled for undici.`);
    } else {
      console.error(`[TMDB] Unsupported proxy protocol: ${proxyUrlObj.protocol}. Falling back.`);
      dispatcher = null;
    }
  } catch (error: any) {
    console.error(`[TMDB] Invalid SOCKS_PROXY_URL. Falling back. Error: ${error.message}`);
    dispatcher = null;
  }
}

if (!dispatcher) {
  if (HTTP_PROXY_URL) {
    try {
      dispatcher = new ProxyAgent({ uri: new URL(HTTP_PROXY_URL).toString(), allowH2: false });
      console.log('[TMDB] Using global HTTP proxy.');
    } catch (error: any) {
      console.error(`[TMDB] Invalid HTTP_PROXY URL. Using direct connection. Error: ${error.message}`);
      dispatcher = new Agent({ allowH2: false, connect: { timeout: 10000 } });
    }
  } else {
    const { KEEP_ALIVE } = require('../utils/httpClient');
    dispatcher = new Agent({ allowH2: false, connect: { timeout: 10000 }, ...KEEP_ALIVE });
    consola.debug('[TMDB] undici agent is enabled for direct connections.');
  }
}

function tmdbApiTtl(): number {
  return envInt('TMDB_API_CACHE_TTL', 24 * 60 * 60, 60);
}

function tmdbNotFoundTtl(): number {
  return envInt('TMDB_NOT_FOUND_CACHE_TTL', 6 * 60 * 60, 60);
}

const TMDB_NOT_FOUND = Object.freeze({ tmdbNotFound: true });

const keepsNotFound = {
  resultClassifier: (result: any, error: any, key: string | null) =>
    result?.tmdbNotFound === true ? { type: 'EMPTY_RESULT', ttl: tmdbNotFoundTtl() } : classifyResult(result, error, key),
};

/** A TMDB read kept in the global cache. A 404 is kept too, for a shorter while, so a missing title or season is not asked for on every request; it reads as null. */
async function cachedTmdb(key: string, fetch: () => Promise<any>, ttl: number): Promise<any> {
  const found = await cacheWrapGlobal(key, async () => (await fetch()) ?? TMDB_NOT_FOUND, ttl, keepsNotFound);
  return found?.tmdbNotFound === true ? null : found;
}

const scrapedImdbIdCache = new LRUCache<string, string>({
  max: parseInt(process.env.TMDB_SCRAPED_IMDB_CACHE_MAX || '', 10) || 10000,
  ttl: 24 * 60 * 60 * 1000,
});

interface TmdbRequestError extends Error {
    statusCode?: number;
    isRetryable?: boolean;
    retryDelay?: number;
}

function normalizeImdbMatchTitle(t: string): string {
  return (t || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Trusts a title-search IMDb candidate only when its title matches one of the
// TMDB titles (exact, or a full token subset/superset) within a one-year window,
// rejecting loose fuzzy matches that merely share a release year.
function isLikelyImdbTitleMatch(candidateName: string | undefined, candidateYear: number | string | undefined, acceptableTitles: (string | undefined)[], expectedYear: string | undefined): boolean {
  const candidate = normalizeImdbMatchTitle(candidateName || '');
  if (!candidate) return false;

  if (expectedYear && candidateYear) {
    const a = parseInt(String(expectedYear).substring(0, 4));
    const b = parseInt(String(candidateYear).toString().substring(0, 4));
    if (!isNaN(a) && !isNaN(b) && Math.abs(a - b) > 1) return false;
  }

  const candidateTokens = candidate.split(' ').filter(Boolean);
  for (const raw of acceptableTitles) {
    const t = normalizeImdbMatchTitle(raw || '');
    if (!t) continue;
    if (t === candidate) return true;
    const tTokens = t.split(' ').filter(Boolean);
    if (!tTokens.length) continue;
    const tInCandidate = tTokens.every(tok => candidateTokens.includes(tok));
    const candidateInT = candidateTokens.every(tok => tTokens.includes(tok));
    if (tInCandidate || candidateInT) return true;
  }
  return false;
}

async function makeTmdbRequest(endpoint: string, apiKey: string, params: Record<string, any> = {}, method = 'GET', body: any = null, config: UserConfig = {} as UserConfig): Promise<any> {
  if (!apiKey) throw new Error("TMDB API key is required.");
  
  const queryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
          queryParams.append(key, String(value));
      }
  }
  queryParams.append('api_key', apiKey);
  
  const url = `${TMDB_API_URL}${endpoint}?${queryParams.toString()}`;

  let attempt = 0;
  const maxRetries = 3;
  let lastError: any;

  while(attempt < maxRetries) {
    attempt++;
    const startTime = Date.now();
    
    try {
      const response = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        dispatcher: dispatcher,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000)
      });

      const responseTime = Date.now() - startTime;

      // Handle 429 specifically with backoff
      if (response.status === 429) {
          await response.body?.cancel().catch(() => undefined);
          const retryAfterHeader = response.headers.get('retry-after');
          const retryAfter = parseInt(retryAfterHeader || '5', 10);
          const waitTime = retryAfter * 1000 + 50; // Add buffer
          
          const rateLimitError = new Error(`Rate limit hit (429)`) as TmdbRequestError;
          rateLimitError.isRetryable = true;
          rateLimitError.retryDelay = waitTime;
          rateLimitError.statusCode = 429;
          throw rateLimitError;
      }

      if (!response.ok) {
        // Fast fail for non-retryable errors (Auth, Bad Request, etc)
        if (NON_RETRYABLE_CODES.has(response.status)) {
             // Special handling for 404 - return null/empty instead of throwing if expected
             if (response.status === 404) {
                 await response.body?.cancel().catch(() => undefined);
                 consola.warn(`[TMDB] Resource not found for ${endpoint}`);
                 return null;
             }
             const errorBody: any = await response.json().catch(() => ({}));
             const errorMessage = errorBody.status_message || `Request failed with status ${response.status}`;
             const fatalError = new Error(errorMessage) as TmdbRequestError;
             fatalError.statusCode = response.status;
             throw fatalError;
        }
        
        // Retryable server errors (500, 502, etc)
        const errorBody: any = await response.json().catch(() => ({}));
        const errorMessage = errorBody.status_message || `Request failed with status ${response.status}`;
        throw new Error(errorMessage);
      }

      // Track successful request
      const rateLimitHeaders = {
        limit: response.headers.get('x-ratelimit-limit'),
        remaining: response.headers.get('x-ratelimit-remaining'),
        reset: response.headers.get('x-ratelimit-reset')
      };
      requestTracker.trackProviderCall('tmdb', responseTime, true, rateLimitHeaders as any);
      
      const data: any = await response.json();
      
      // --- IMDb ID Enrichment Logic ---
      const isMovieDetailEndpoint = endpoint.match(/^\/movie\/(\d+)$/);
      const currentTmdbId = isMovieDetailEndpoint ? isMovieDetailEndpoint[1] : null;
      const isSeriesDetailEndpoint = endpoint.match(/^\/tv\/(\d+)$/);
      const type = isMovieDetailEndpoint ? 'movie' : isSeriesDetailEndpoint ? 'series' : null;
      
      let nameToImdbTitle = data.original_title || data.title;
      
      // Strategy 1: NameToImdb Lookup
      if (!data.imdb_id && currentTmdbId && type && data.release_date) {
          const startTime = Date.now();
          if (data.translations) {
            const Utils = require('../utils/parseProps');
            const translation = Utils.processTitleTranslations(data.translations, 'en-US', data.original_title, type);
            if (translation && translation.trim() !== '') {
              nameToImdbTitle = translation;
            }
          }
          const { imdbSearchResult, info } = await new Promise<{ imdbSearchResult: any; info: any }>((resolve) => {
            nameToImdb(
              {
                name: nameToImdbTitle || "",
                type: type,
                year: data.release_date.substring(0, 4),
                strict: true
              },
              (err: any, result: any, inf: any) => resolve(err ? { imdbSearchResult: null, info: null } : { imdbSearchResult: result, info: inf })
            );
          });

          let verified = false;
          if (imdbSearchResult) {
              const acceptableTitles = [data.original_title, data.title, nameToImdbTitle];
              let candidateName = info?.meta?.name;
              let candidateYear = info?.meta?.year;
              if (!candidateName) {
                  const candidateMeta = await getMetaFromImdbIo(imdbSearchResult, type);
                  candidateName = candidateMeta?.name;
                  candidateYear = candidateMeta?.year || candidateMeta?.releaseInfo;
              }
              verified = isLikelyImdbTitleMatch(candidateName, candidateYear, acceptableTitles, data.release_date);
              if (verified) {
                  data.imdb_id = imdbSearchResult;
                  if (!data.external_ids) data.external_ids = {};
                  data.external_ids.imdb_id = imdbSearchResult;
              } else {
                  consola.warn(`[TMDB] Rejected nameToImdb match for ${type} ${currentTmdbId} ("${nameToImdbTitle}"): ${imdbSearchResult} ("${candidateName}") failed title verification`);
              }
          }

          const duration = Date.now() - startTime;
          timingMetrics.recordTiming('nameToImdb_lookup', duration, { type, success: verified });
      }

      // Strategy 2: Scraper Fallback
      if (!data.imdb_id && currentTmdbId && type && config?.tmdb?.scrapeImdb) {
          if (scrapedImdbIdCache.has(currentTmdbId)) {
              const cachedImdbId = scrapedImdbIdCache.get(currentTmdbId);
              data.imdb_id = cachedImdbId;
              if (!data.external_ids) data.external_ids = {};
              data.external_ids.imdb_id = cachedImdbId;
          } else { 
              const titleForScraper = data.original_title || data.title || null;

              if (titleForScraper) {
                  const scrapeStartTime = Date.now();
                  const imdbScrapedResult = await scrapeSingleImdbResultByTitle(titleForScraper, type);
                  
                  if (imdbScrapedResult && imdbScrapedResult.imdbId) {
                      const foundImdbId = imdbScrapedResult.imdbId;
                      // Verify scraped ID metadata to ensure match (prevent false positives)
                      const foundImdbMeta = await getMetaFromImdbIo(foundImdbId, type);
                      
                      let isValidMatch = true;
                      if (!foundImdbMeta) isValidMatch = false;
                      else if (foundImdbMeta.releaseInfo?.includes('-') && type === 'movie') isValidMatch = false; // TV movie vs Movie check

                      if (isValidMatch) {
                        data.imdb_id = foundImdbId;
                        if (!data.external_ids) data.external_ids = {};
                        data.external_ids.imdb_id = foundImdbId;
                        scrapedImdbIdCache.set(currentTmdbId, foundImdbId);
                      }
                      
                      timingMetrics.recordTiming('imdb_scrape_lookup', Date.now() - scrapeStartTime, { 
                        type, 
                        success: isValidMatch,
                        method: 'scrape'
                      });
                  }
              }
          }
      }

      return data;
    } catch (error: any) {
      lastError = error;
      const responseTime = Date.now() - startTime;
      requestTracker.trackProviderCall('tmdb', responseTime, false);
      
      // Check for non-retryable errors to exit loop early
      if (error.statusCode && NON_RETRYABLE_CODES.has(error.statusCode)) {
          throw error;
      }

      const delay = error.retryDelay || (1000 * Math.pow(2, attempt - 1));

      const isNetworkError = error.name === 'TypeError' && error.message === 'fetch failed';
      const isUndiciError = typeof error.code === 'string' && error.code.startsWith('UND_ERR_');
      const isTimeout = error.name === 'TimeoutError' || error.name === 'AbortError';

      if (attempt < maxRetries && (error.isRetryable || isUndiciError || isNetworkError || isTimeout)) {
        consola.debug(`[TMDB] Request to ${endpoint} failed. Retrying in ${delay}ms (attempt ${attempt}/${maxRetries}). Error: ${error.message}`);
        await new Promise(resolve => setTimeout(resolve, delay));
      } else {
        throw lastError;
      }
    }
  }
}

const accountDetailsCache = new LRUCache<string, any>({
  max: ACCOUNT_DETAILS_CACHE_MAX,
  ttl: ACCOUNT_DETAILS_CACHE_TTL_MS,
});
const accountDetailsInflight = new Map<string, Promise<any>>();

function getAccountDetailsCacheKey(sessionId: string, apiKey: string): string {
  return `${apiKey}:${sessionId}`;
}

async function getAccountDetails(sessionId: string, apiKey: string) {
    if (!sessionId) throw new Error("Session ID is required for account actions.");
    const cacheKey = getAccountDetailsCacheKey(sessionId, apiKey);
    const cached = accountDetailsCache.get(cacheKey);
    if (cached) {
        return cached;
    }

    const existingRequest = accountDetailsInflight.get(cacheKey);
    if (existingRequest) {
        return existingRequest;
    }

    const request = (async () => {
      try {
        const details = await makeTmdbRequest('/account', apiKey, { session_id: sessionId }, 'GET', null, {} as UserConfig);
        if (details) {
            accountDetailsCache.set(cacheKey, details);
        }
        return details;
      } finally {
        accountDetailsInflight.delete(cacheKey);
      }
    })();

    accountDetailsInflight.set(cacheKey, request);
    return request;
}
function effectiveApiKey(config: UserConfig | null | undefined): string | undefined {
    return config?.apiKeys?.tmdb || process.env.TMDB_API_KEY || process.env.TMDB_API || process.env.BUILT_IN_TMDB_API_KEY || undefined;
}

function getApiKey(config: UserConfig = {} as UserConfig): string {
    const key = effectiveApiKey(config);
    if (!key) throw Object.assign(new Error("TMDB API key not found in config or environment."), { code: 'TMDB_KEY_MISSING' });
    return key;
}

export function hasTmdbKey(config: UserConfig = {} as UserConfig): boolean {
  return !!effectiveApiKey(config);
}

export function tmdbKeyId(config: UserConfig = {} as UserConfig): string {
  const key = effectiveApiKey(config);
  return key ? createHash('sha256').update(key).digest('hex').slice(0, 16) : '';
}

function normalizeCommaListParam(value: any): string {
  const raw = Array.isArray(value) ? value.join(',') : String(value);
  const tokens = raw
    .split(',')
    .map(token => token.trim())
    .filter(token => token !== '');

  return Array.from(new Set(tokens))
    .sort()
    .join(',');
}

function normalizeTmdbCacheQueryParams(params: Record<string, any> = {}): Record<string, any> {
  const normalized: Record<string, any> = {};

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    normalized[key] = COMMA_LIST_QUERY_PARAMS.has(key)
      ? normalizeCommaListParam(value)
      : value;
  }

  return normalized;
}

function getTmdbQueryCacheSuffix(queryParams: Record<string, any> = {}): string {
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  return Object.keys(normalizedQueryParams).length > 0
    ? `:${stableStringify(normalizedQueryParams)}`
    : '';
}

// --- Endpoints ---

// Cache language/translation data as it changes rarely (24h)
export async function languages(config: UserConfig) {
  return cacheWrapGlobal('tmdb:languages', () => 
    makeTmdbRequest('/configuration/languages', getApiKey(config), {}, 'GET', null, config)
      .then(normalizeTmdbLanguagesForCache),
    24 * 60 * 60
  );
}

export async function primaryTranslations(config: UserConfig) {
  return cacheWrapGlobal('tmdb:primary_translations', () => 
    makeTmdbRequest('/configuration/primary_translations', getApiKey(config), {}, 'GET', null, config)
      .then(normalizeTmdbPrimaryTranslationsForCache),
    24 * 60 * 60
  );
}

export async function movieInfo(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:movie:detail:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/movie/${id}`, getApiKey(config), normalizedQueryParams, 'GET', null, config),
    tmdbApiTtl()
  );
}
export async function tvInfo(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:tv:detail:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/tv/${id}`, getApiKey(config), normalizedQueryParams, 'GET', null, config),
    tmdbApiTtl()
  );
}

export async function alternativeTitles(kind: 'movie' | 'tv', id: number | string, config: UserConfig): Promise<string[]> {
  const found = await cachedTmdb(`tmdb:${kind}:alternative_titles:${id}`, () =>
    makeTmdbRequest(`/${kind}/${id}/alternative_titles`, getApiKey(config), {}, 'GET', null, config),
    tmdbApiTtl()
  );
  return (found?.titles ?? found?.results ?? []).map((one: any) => one?.title).filter(Boolean);
}

export async function movieRecommendations(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:movie:recommendations:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/movie/${id}/recommendations`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbRecommendationsForCache),
    tmdbApiTtl()
  );
}

export async function tvRecommendations(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:tv:recommendations:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/tv/${id}/recommendations`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbRecommendationsForCache),
    tmdbApiTtl()
  );
}

export async function movieReleaseDates(id: string, config: UserConfig) {
  return cachedTmdb(`tmdb:movie:release_dates:${id}`, () =>
    makeTmdbRequest(`/movie/${id}/release_dates`, getApiKey(config), {}, 'GET', null, config),
    7 * 24 * 60 * 60
  );
}

export async function tvContentRatings(id: string, config: UserConfig) {
  return cachedTmdb(`tmdb:tv:content_ratings:${id}`, () =>
    makeTmdbRequest(`/tv/${id}/content_ratings`, getApiKey(config), {}, 'GET', null, config),
    7 * 24 * 60 * 60
  );
}

export async function networkInfo(id: string | number, config: UserConfig) {
  return cacheWrapGlobal(`tmdb:network:${id}`, () =>
    makeTmdbRequest(`/network/${id}`, getApiKey(config), {}, 'GET', null, config),
    30 * 24 * 60 * 60
  );
}

export async function movieKeywords(id: string, config: UserConfig) {
  return cachedTmdb(`tmdb:movie:keywords:${id}`, () =>
    makeTmdbRequest(`/movie/${id}/keywords`, getApiKey(config), {}, 'GET', null, config),
    7 * 24 * 60 * 60
  );
}

export async function tvKeywords(id: string, config: UserConfig) {
  return cachedTmdb(`tmdb:tv:keywords:${id}`, () =>
    makeTmdbRequest(`/tv/${id}/keywords`, getApiKey(config), {}, 'GET', null, config),
    7 * 24 * 60 * 60
  );
}

export function keywordNamesOf(reply: any): string[] | undefined {
  const block = reply?.keywords;
  const list = Array.isArray(block) ? block : block?.keywords ?? block?.results ?? reply?.results;
  if (!Array.isArray(list)) return undefined;
  const names = list.map((keyword: any) => keyword?.name).filter((name: unknown): name is string => typeof name === 'string' && name.length > 0);
  return names.length ? names : undefined;
}

export async function titleKeywordNames(id: string | number | null | undefined, type: string, config: UserConfig): Promise<string[] | undefined> {
  if (!id) return undefined;
  try {
    return keywordNamesOf(type === 'movie' ? await movieKeywords(String(id), config) : await tvKeywords(String(id), config));
  } catch {
    return undefined;
  }
}

const EXTERNAL_IDS_NOT_FOUND = { status: 'not_found' };

export async function movieExternalIds(id: string, config: UserConfig) {
  const found = await cacheWrapGlobal(`tmdb:movie:external_ids:${id}`, () =>
    makeTmdbRequest(`/movie/${id}/external_ids`, getApiKey(config), {}, 'GET', null, config)
      .then((ids: any) => (ids ? normalizeTmdbExternalIdsForCache(ids) : EXTERNAL_IDS_NOT_FOUND)),
    tmdbApiTtl()
  );
  return found?.status === EXTERNAL_IDS_NOT_FOUND.status ? null : found;
}

export async function tvExternalIds(id: string, config: UserConfig) {
  const found = await cacheWrapGlobal(`tmdb:tv:external_ids:${id}`, () =>
    makeTmdbRequest(`/tv/${id}/external_ids`, getApiKey(config), {}, 'GET', null, config)
      .then((ids: any) => (ids ? normalizeTmdbExternalIdsForCache(ids) : EXTERNAL_IDS_NOT_FOUND)),
    tmdbApiTtl()
  );
  return found?.status === EXTERNAL_IDS_NOT_FOUND.status ? null : found;
}

export async function movieCredits(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  return cachedTmdb(`tmdb:movie:credits:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`, () =>
    makeTmdbRequest(`/movie/${id}/credits`, getApiKey(config), normalizedQueryParams, 'GET', null, config),
    tmdbApiTtl()
  );
}

export async function tvCredits(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  return cachedTmdb(`tmdb:tv:credits:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`, () =>
    makeTmdbRequest(`/tv/${id}/credits`, getApiKey(config), normalizedQueryParams, 'GET', null, config),
    tmdbApiTtl()
  );
}

export async function searchMovie(params: any, config: UserConfig) {
  const startTime = Date.now();
  const query = params.query || 'unknown';
  consola.info(`[TMDB] Starting movie search for: "${query}"`);
  
  const result = await makeTmdbRequest('/search/movie', getApiKey(config), params, 'GET', null, config);
  
  const searchTime = Date.now() - startTime;
  const resultCount = result?.results?.length || 0;
  consola.info(`[TMDB] Movie search completed in ${searchTime}ms, found ${resultCount} results`);
  
  return result;
}

export async function searchTv(params: any, config: UserConfig) {
  const startTime = Date.now();
  const query = params.query || 'unknown';
  consola.info(`[TMDB] Starting TV search for: "${query}"`);
  
  const result = await makeTmdbRequest('/search/tv', getApiKey(config), params, 'GET', null, config);
  
  const searchTime = Date.now() - startTime;
  const resultCount = result?.results?.length || 0;
  consola.info(`[TMDB] TV search completed in ${searchTime}ms, found ${resultCount} results`);
  
  return result;
}

export async function searchPerson(params: any, config: UserConfig) {
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(params);
  const cacheKey = `tmdb:search:person${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest('/search/person', getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbPersonSearchForCache),
    tmdbApiTtl()
  );
}

export async function personInfo(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:person:detail:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/person/${id}`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbPersonForCache),
    tmdbApiTtl()
  );
}

export async function personMovieCredits(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:person:movie_credits:v2:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/person/${id}/movie_credits`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbPersonCreditsForCache),
    tmdbApiTtl()
  );
}

export async function personTvCredits(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:person:tv_credits:v2:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/person/${id}/tv_credits`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbPersonCreditsForCache),
    tmdbApiTtl()
  );
}

export async function find(params: any, config: UserConfig) {
  return makeTmdbRequest(`/find/${params.id}`, getApiKey(config), { external_source: params.external_source }, 'GET', null, config);
}

export async function collectionInfo(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:collection:detail:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/collection/${id}`, getApiKey(config), normalizedQueryParams, 'GET', null, config),
    tmdbApiTtl()
  );
}

export async function searchCollection(params: any, config: UserConfig) {
  return makeTmdbRequest('/search/collection', getApiKey(config), params, 'GET', null, config);
}

export async function discoverMovie(params: any, config: UserConfig) {
  return makeTmdbRequest('/discover/movie', getApiKey(config), params, 'GET', null, config);
}

export async function discoverTv(params: any, config: UserConfig) {
  return makeTmdbRequest('/discover/tv', getApiKey(config), params, 'GET', null, config);
}

export async function searchCompany(params: any, config: UserConfig) {
  return makeTmdbRequest('/search/company', getApiKey(config), params, 'GET', null, config);
}

/** TMDB answers with null names for a language it has not translated; those come from the English list. */
async function fetchGenreList(kind: 'movie' | 'tv', params: any, config: UserConfig): Promise<any> {
  const list = await makeTmdbRequest(`/genre/${kind}/list`, getApiKey(config), params, 'GET', null, config)
    .then(normalizeTmdbGenreListForCache);
  if (allGenresNamed(list?.genres)) return list;

  const english = params.language === 'en-US' ? null : await genreList(kind, { language: 'en-US' }, config);
  const names = new Map<number, string>((english?.genres ?? []).map((genre: any) => [genre.id, genre.name]));
  const genres = list.genres
    .map((genre: any) => (genre?.name ? genre : { ...genre, name: names.get(genre?.id) }))
    .filter((genre: any) => genre.name);
  return { ...list, genres };
}

export function allGenresNamed(genres: any): boolean {
  return !Array.isArray(genres) || genres.every((genre) => genre?.name);
}

async function genreList(kind: 'movie' | 'tv', params: any, config: UserConfig): Promise<any> {
  return cacheWrapGlobal(
    `tmdb:genre:${kind}:${params.language || 'en'}`,
    () => fetchGenreList(kind, params, config),
    30 * 24 * 60 * 60,
    { upstream: true, accept: (saved: any) => allGenresNamed(saved?.genres) }
  );
}

export async function genreMovieList(params: any, config: UserConfig) {
  return genreList('movie', params, config);
}

export async function genreTvList(params: any, config: UserConfig) {
  return genreList('tv', params, config);
}

export async function requestToken(config: UserConfig) { 
  return makeTmdbRequest('/authentication/token/new', getApiKey(config), {}, 'GET', null, config);
}

export async function sessionId(params: any, config: UserConfig) { 
  return makeTmdbRequest('/authentication/session/new', getApiKey(config), {}, 'POST', params, config);
}

export async function accountFavoriteMovies(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const account = await getAccountDetails(params.session_id, apiKey);
  return makeTmdbRequest(`/account/${account.id}/favorite/movies`, apiKey, params, 'GET', null, config);
}

export async function accountFavoriteTv(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const account = await getAccountDetails(params.session_id, apiKey);
  return makeTmdbRequest(`/account/${account.id}/favorite/tv`, apiKey, params, 'GET', null, config);
}

export async function accountMovieWatchlist(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const account = await getAccountDetails(params.session_id, apiKey);
  return makeTmdbRequest(`/account/${account.id}/watchlist/movies`, apiKey, params, 'GET', null, config);
}

export async function accountTvWatchlist(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const account = await getAccountDetails(params.session_id, apiKey);
  return makeTmdbRequest(`/account/${account.id}/watchlist/tv`, apiKey, params, 'GET', null, config);
}

export async function getTmdbListDetails(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const listId = params.list_id;
  consola.info(`[TMDB] Fetching list details for list ID: ${listId}`);
  return makeTmdbRequest(`/list/${listId}`, apiKey, params, 'GET', null, config);
}

export async function getTmdbListItems(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  const listId = params.list_id;
  consola.info(`[TMDB] Fetching list items for list ID: ${listId}, page: ${params.page || 1}`);
  
  const result = await makeTmdbRequest(`/list/${listId}`, apiKey, params, 'GET', null, config);
  
  return {
    items: result.items || [],
    page: result.page || 1,
    total_pages: result.total_pages || 1,
    total_results: result.total_results || 0,
    list_name: result.name || '',
    list_description: result.description || ''
  };
}

export async function getMovieCertifications(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  return cacheWrapGlobal(`tmdb:movie:release_dates:${params.id}`, () =>
    makeTmdbRequest(`/movie/${params.id}/release_dates`, apiKey, params, 'GET', null, config)
      .then(normalizeTmdbReleaseDatesForCache),
    24 * 60 * 60 // 24 hours
  );
}

export async function getTvCertifications(params: any, config: UserConfig) {
  const apiKey = getApiKey(config);
  return cacheWrapGlobal(`tmdb:tv:content_ratings:${params.id}`, () =>
    makeTmdbRequest(`/tv/${params.id}/content_ratings`, apiKey, params, 'GET', null, config)
      .then(normalizeTmdbContentRatingsForCache),
    24 * 60 * 60 
  );
}

export function filterTmdbWatchProvidersByRegion(providers: any[], region: string) {
  const normalizedRegion = String(region || '').toUpperCase();
  if (!normalizedRegion) return [];

  return providers
    .filter((provider: any) => {
      const priorities = provider?.display_priorities;
      return !!provider?.provider_id
        && !!priorities
        && Object.prototype.hasOwnProperty.call(priorities, normalizedRegion);
    })
    .map((provider: any) => ({
      ...provider,
      display_priority: Number(provider.display_priorities[normalizedRegion]),
    }))
    .sort((a: any, b: any) => {
      const priorityA = Number.isFinite(a.display_priority) ? a.display_priority : Number.MAX_SAFE_INTEGER;
      const priorityB = Number.isFinite(b.display_priority) ? b.display_priority : Number.MAX_SAFE_INTEGER;
      return priorityA - priorityB;
    });
}

export async function getTmdbWatchProviderList(mediaType: string, config: UserConfig) {
  const normalizedMediaType = mediaType === 'tv' ? 'tv' : 'movie';
  const apiKey = getApiKey(config);
  return cacheWrapGlobal(
    `tmdb:watch_providers:${normalizedMediaType}:global`,
    () => makeTmdbRequest(`/watch/providers/${normalizedMediaType}`, apiKey, {}, 'GET', null, config),
    7 * 24 * 60 * 60
  );
}

export async function getTmdbWatchProviderListForRegion(mediaType: string, region: string, config: UserConfig) {
  const normalizedMediaType = mediaType === 'tv' ? 'tv' : 'movie';
  const normalizedRegion = String(region || '').toUpperCase();
  if (!normalizedRegion) {
    return getTmdbWatchProviderList(normalizedMediaType, config);
  }

  const apiKey = getApiKey(config);
  return cacheWrapGlobal(
    `tmdb:watch_providers:${normalizedMediaType}:${normalizedRegion}`,
    () => makeTmdbRequest(
      `/watch/providers/${normalizedMediaType}`,
      apiKey,
      { watch_region: normalizedRegion },
      'GET',
      null,
      config
    ),
    7 * 24 * 60 * 60
  );
}

export async function getTmdbWatchProvidersForRegion(mediaType: string, region: string, config: UserConfig) {
  const normalizedMediaType = mediaType === 'tv' ? 'tv' : 'movie';
  const normalizedRegion = String(region || '').toUpperCase();
  const data = await getTmdbWatchProviderListForRegion(normalizedMediaType, normalizedRegion, config);
  const providers = Array.isArray(data?.results) ? data.results : [];
  return {
    mediaType: normalizedMediaType,
    watch_region: normalizedRegion,
    providers: providers
      .filter((provider: any) => !!provider?.provider_id)
      .sort((a: any, b: any) => {
        const priorityA = Number.isFinite(a.display_priority) ? a.display_priority : Number.MAX_SAFE_INTEGER;
        const priorityB = Number.isFinite(b.display_priority) ? b.display_priority : Number.MAX_SAFE_INTEGER;
        return priorityA - priorityB;
      }),
  };
}

export async function getMovieWatchProviders(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const cacheKey = `tmdb:movie:watch_providers:${id}${getTmdbQueryCacheSuffix(queryParams)}`;
  const data = await cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/movie/${id}/watch/providers`, getApiKey(config), queryParams, 'GET', null, config),

    tmdbApiTtl()
  );
  if (data?.results) {
    const country = config.language?.split('-')[1] || 'US';
    const countryProviders = data.results[country];
    
    if (countryProviders) {
      const providers: any[] = [];
      ['flatrate', 'buy', 'rent'].forEach(type => {
         if (countryProviders[type]) {
             countryProviders[type].forEach((provider: any) => {
                 providers.push({
                    name: provider.provider_name,
                    logo: provider.logo_path ? `https://image.tmdb.org/t/p/w500${provider.logo_path}` : null,
                    id: provider.provider_id,
                    type: type,
                    priority: provider.display_priority
                 });
             });
         }
      });
      providers.sort((a, b) => a.priority - b.priority);
      return { country, link: countryProviders.link, providers };
    }
  }
  return null;
}

export function getWatchProviders(data: any, config: UserConfig) {
  if (data?.results) {
    const country = config.language?.split('-')[1] || 'US';
    const countryProviders = data.results[country];
    
    if (countryProviders) {
      const providers: any[] = [];
      ['flatrate', 'buy', 'rent'].forEach(type => {
         if (countryProviders[type]) {
             countryProviders[type].forEach((provider: any) => {
                 providers.push({
                    name: provider.provider_name,
                    logo: provider.logo_path ? `https://image.tmdb.org/t/p/w500${provider.logo_path}` : null,
                    id: provider.provider_id,
                    type: type,
                    priority: provider.display_priority
                 });
             });
         }
      });
      providers.sort((a, b) => a.priority - b.priority);
      return { country, link: countryProviders.link, providers };
    }
  }
  return null;
}

export async function getTmdbImages(mediaType: string, tmdbId: string, config: UserConfig) {
  if (!tmdbId) return { posters: [], backdrops: [], logos: [] };
  try {
    const endpoint = `/${mediaType}/${tmdbId}/images`;
    // This makes ONE network request.
    return cachedTmdb(`tmdb:${mediaType}:images:${tmdbId}`, () =>
      makeTmdbRequest(endpoint, getApiKey(config), {}, 'GET', null, config)
        .then(normalizeTmdbImagesForCache),
      tmdbApiTtl()
    ) || { posters: [], backdrops: [], logos: [] };
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get images for ${mediaType} ${tmdbId}:`, error.message);
    return { posters: [], backdrops: [], logos: [] };
  }
}

export async function getTvWatchProviders(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const cacheKey = `tmdb:tv:watch_providers:${id}${getTmdbQueryCacheSuffix(queryParams)}`;
  const data = await cacheWrapGlobal(cacheKey, () =>
    makeTmdbRequest(`/tv/${id}/watch/providers`, getApiKey(config), queryParams, 'GET', null, config),

    tmdbApiTtl()
  );
  if (data?.results) {
    const country = config.language?.split('-')[1] || 'US';
    const countryProviders = data.results[country];
    if (countryProviders) {
        const providers: any[] = [];
        ['flatrate', 'buy', 'rent'].forEach(type => {
             if (countryProviders[type]) {
                 countryProviders[type].forEach((provider: any) => {
                     providers.push({
                        name: provider.provider_name,
                        logo: provider.logo_path ? `https://image.tmdb.org/t/p/w500${provider.logo_path}` : null,
                        id: provider.provider_id,
                        type: type,
                        priority: provider.display_priority
                     });
                 });
             }
        });
        providers.sort((a, b) => a.priority - b.priority);
        return { country, link: countryProviders.link, providers };
    }
  }
  return null;
}

/** utils/tmdbLocalization.ts copies this matching rule; relax one, relax both. */
export function getTranslations(translations: any, language: string) {
  if (translations?.translations) {
    const iso639 = language.split('-')[0];
    const iso3166 = language.split('-')[1];
    const translation = translations.translations.find((t: any) => t.iso_639_1 === iso639 && t.iso_3166_1 === iso3166);
    if (translation) {
      return translation;
    }
    return null;
  }
  return null;
}

export async function getTmdbMoviePoster(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;
  
  try {
    const images = await getTmdbImages('movie', tmdbId, config);
    
    if (images && images.posters && images.posters.length > 0) {
      const poster = selectTmdbImageByLang(images.posters, config);
      if (poster) {
        return tmdbImageUrl(tmdbPosterSize(), poster.file_path);
      }
    }
    
    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get movie poster for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function getTmdbSeriesPoster(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;
  
  try {
    const images = await getTmdbImages('tv', tmdbId, config);
    
    if (images && images.posters && images.posters.length > 0) {
      const poster = selectTmdbImageByLang(images.posters, config);
      if (poster) {
        return tmdbImageUrl(tmdbPosterSize(), poster.file_path);
      }
    }
    
    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get series poster for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function getTmdbMovieBackground(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;
  
  try {
    const images = await getTmdbImages('movie', tmdbId, config);
    
    if (images && images.backdrops && images.backdrops.length > 0) {
      const backdrop = selectTmdbImageByLang(images.backdrops, config);
      if (backdrop) {
        return tmdbImageUrl(tmdbBackdropSize(backdrop.width), backdrop.file_path);
      }
    }
    
    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get movie background for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function getTmdbSeriesBackground(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;
  
  try {
    const images = await getTmdbImages('tv', tmdbId, config);
    
    if (images && images.backdrops && images.backdrops.length > 0) {
      const backdrop = selectTmdbImageByLang(images.backdrops, config);
      if (backdrop) {
        return tmdbImageUrl(tmdbBackdropSize(backdrop.width), backdrop.file_path);
      }
    }
    
    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get series background for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function getTmdbMovieLogo(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;
  
  try {
    const images = await getTmdbImages('movie', tmdbId, config);
    
    if (images && images.logos && images.logos.length > 0) {
      const logo = selectTmdbImageByLang(images.logos, config);
      if (logo) {
        return tmdbImageUrl(tmdbLogoSize(logo.width), logo.file_path);
      }
    }

    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get movie logo for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function getTmdbSeriesLogo(tmdbId: string, config: UserConfig) {
  if (!tmdbId) return null;

  try {
    const images = await getTmdbImages('tv', tmdbId, config);

    if (images && images.logos && images.logos.length > 0) {
      const logo = selectTmdbImageByLang(images.logos, config);
      if (logo) {
        return tmdbImageUrl(tmdbLogoSize(logo.width), logo.file_path);
      }
    }

    return null;
  } catch (error: any) {
    consola.warn(`[TMDB] Failed to get series logo for TMDB ID ${tmdbId}:`, error.message);
    return null;
  }
}

export async function trending(params: any, config: UserConfig) {
    return makeTmdbRequest(`/trending/${params.media_type}/${params.time_window}`, getApiKey(config), params, 'GET', null, config);
}

export async function seasonInfo(params: any, config: UserConfig) {
  const { id, season_number, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:tv:season:${id}:${season_number}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/tv/${id}/season/${season_number}`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbSeasonForCache),
    tmdbApiTtl()
  );
}

export async function movieImages(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:movie:images:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/movie/${id}/images`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbImagesForCache),
    tmdbApiTtl()
  );
}

export async function tvImages(params: any, config: UserConfig) {
  const { id, ...queryParams } = params;
  const normalizedQueryParams = normalizeTmdbCacheQueryParams(queryParams);
  const cacheKey = `tmdb:tv:images:${id}${getTmdbQueryCacheSuffix(normalizedQueryParams)}`;
  return cachedTmdb(cacheKey, () =>
    makeTmdbRequest(`/tv/${id}/images`, getApiKey(config), normalizedQueryParams, 'GET', null, config)
      .then(normalizeTmdbImagesForCache),
    tmdbApiTtl()
  );
}

module.exports = {
  hasTmdbKey,
  tmdbKeyId,
  makeTmdbRequest,
  alternativeTitles,
  movieRecommendations,
  tvRecommendations,
  movieInfo,
  tvInfo,
  searchMovie,
  searchTv,
  searchPerson,
  personInfo,
  personMovieCredits,
  personTvCredits,
  find,
  languages,
  primaryTranslations,
  discoverMovie,
  discoverTv,
  searchCompany,
  collectionInfo,
  searchCollection,
  seasonInfo,
  trending,
  genreMovieList,
  genreTvList,
  allGenresNamed,
  requestToken,
  sessionId,
  getAccountDetails,
  accountFavoriteMovies,
  accountFavoriteTv,
  accountMovieWatchlist,
  accountTvWatchlist,
  getTmdbListDetails,
  getTmdbListItems,
  getMovieCertifications,
  getTvCertifications,
  filterTmdbWatchProvidersByRegion,
  getTmdbWatchProviderList,
  getTmdbWatchProviderListForRegion,
  getTmdbWatchProvidersForRegion,
  getTmdbMoviePoster,
  getTmdbSeriesPoster,
  getTmdbMovieBackground,
  getTmdbSeriesBackground,
  getTmdbMovieLogo,
  getTmdbSeriesLogo,
  getMovieWatchProviders,
  getTvWatchProviders,
  getTranslations,
  movieReleaseDates,
  tvContentRatings,
  networkInfo,
  movieKeywords,
  tvKeywords,
  keywordNamesOf,
  titleKeywordNames,
  movieExternalIds,
  tvExternalIds,
  movieCredits,
  tvCredits,
  getTmdbImages,
  getWatchProviders,
  selectTmdbImageByLang,
  movieImages,
  tvImages,
  __privateTmdbCacheNormalizers: tmdbCacheNormalizers,
  getMemoryStats: () => ({
    accountDetailsCache: accountDetailsCache.size,
    accountDetailsInflight: accountDetailsInflight.size,
    scrapedImdbIdCache: scrapedImdbIdCache.size,
  }),
};
