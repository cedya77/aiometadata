// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
require('dotenv').config();
const {
  cacheWrapCatalog,
  cacheWrapJikanApi,
  stableStringify,
  projectCatalogPayloadForCache,
} = require('./getCache');
const { sleep } = require('../utils/concurrency');
const { parseAnimeCatalogMetaBatch } = require('../utils/parseProps');
const { envInt } = require('../utils/envNumber');
const jikan = require('./mal');
const { buildProxyArtUrl } = require('./posterCache/proxyArt.js');
const database = require('./database');
const redis = require('./redisClient');
const { runWindow, insideWindow, msUntilWindow } = require('./runWindow');
/** Slack for clock skew, so a key already sitting on the target is left alone. */
const EXPIRY_TOLERANCE_MS = 1000;
const consola = require('consola');
const { loadConfigFromDatabase } = require('./configApi.js');
const { applyCatalogKeyArgs, applyCatalogKeyStamps, hiddenCatalogGenre } = require('./catalogKeyArgs');
const { markWarmRunStarted, markWarmRunFinished } = require('./catalogWarmWindow');
const { getTvmazeScheduleCatalog } = require('./tvmazeScheduleCatalog');
const { runWithRequestContext } = require('./logBuffer.js');
const posterCacheConfig = require('./posterCache/config.js');
const { collectWarmupTargets, extractIdsFromWarmerMeta } = require('./warmupTargets.js');
const imageWarmQueue = require('./posterCache/warmQueue.js');
const { isEndOfList, listedTotalOf } = require('./catalogPagination');
const { usesTrailerAddon, queueTrailerWarm, trailerWarmStats, resetTrailerWarm } = require('./trailerProjection');

function pinnedCollectionTasks(config, enabledCatalogs) {
  const tasks = new Map();
  const walk = (folders) => {
    for (const folder of Array.isArray(folders) ? folders : []) {
      for (const source of Array.isArray(folder?.sources) ? folder.sources : []) {
        const genre = typeof source?.genre === 'string' ? source.genre : '';
        if (!genre || genre === 'None') continue;
        const id = String(source.catalogId ?? '').trim();
        const type = String(source.type ?? '').trim().toLowerCase();
        const catalog = enabledCatalogs.find(c =>
          (c.id === id || `${c.id}_${c.type}` === id) && String(c.displayType || c.type).toLowerCase() === type);
        if (catalog) tasks.set(`${catalog.id}|${catalog.type}|${genre}`, { catalog, genre });
      }
      walk(folder?.folders);
    }
  };
  for (const entry of Array.isArray(config?.collections) ? config.collections : []) {
    if (entry?.kind === 'collection') walk(entry.folders);
  }
  return [...tasks.values()];
}

const WARMER_MAL_CATALOGS = new Set([
  'mal.airing', 'mal.upcoming', 'mal.top_movies', 'mal.top_series', 'mal.most_popular', 'mal.most_favorites',
  'mal.top_anime', 'mal.season_top', 'mal.season_top_new', 'mal.80sDecade', 'mal.90sDecade', 'mal.00sDecade',
  'mal.10sDecade', 'mal.20sDecade', 'mal.genres', 'mal.studios', 'mal.schedule', 'mal.seasons',
]);


const logger = consola.create({
  defaults: {
    tag: 'Catalog-Warmer'
  }
});

// Configuration from environment variables
const warmupMode = () => process.env.CACHE_WARMUP_MODE || 'essential'; // 'essential', 'comprehensive'

// Parse UUIDs from environment variable (supports single UUID or comma-separated list)
const parseWarmupUUIDs = () => {
  const uuidString = process.env.CACHE_WARMUP_UUIDS || process.env.CACHE_WARMUP_UUID; // Support both for backward compatibility
  if (!uuidString) return [];
  
  const uuids = uuidString.split(',').map(uuid => uuid.trim()).filter(uuid => uuid.length > 0);
  return uuids.slice(0, 5); // Limit to 5 UUIDs max
};

const WARMUP_CONFIG = {
  enabled: !!(process.env.CACHE_WARMUP_UUIDS || process.env.CACHE_WARMUP_UUID) && warmupMode() === 'comprehensive',
  uuids: parseWarmupUUIDs(),
  intervalHours: Math.max(12, parseFloat(process.env.CATALOG_WARMUP_INTERVAL_HOURS) || 24), // Daily default, minimum 12h (supports fractional hours like 0.5)
  initialDelaySeconds: envInt('CATALOG_WARMUP_INITIAL_DELAY_SECONDS', 300),
  maxPagesPerCatalog: envInt('CATALOG_WARMUP_MAX_PAGES_PER_CATALOG', 100),
  resumeOnRestart: process.env.CATALOG_WARMUP_RESUME_ON_RESTART !== 'false',
  taskDelayMs: envInt('CATALOG_WARMUP_TASK_DELAY_MS', 100),
  logLevel: process.env.CATALOG_WARMUP_LOG_LEVEL || 'info',
  autoOnEpochChange: (process.env.CATALOG_WARMUP_AUTO_ON_EPOCH_CHANGE
    ?? process.env.CATALOG_WARMUP_AUTO_ON_VERSION_CHANGE) === 'true'
};

// Stats tracking - now supports multiple UUIDs
let warmupStats = {
  enabled: WARMUP_CONFIG.enabled,
  lastRun: null,
  nextRun: null,
  isRunning: false,
  totalUUIDs: WARMUP_CONFIG.uuids.length,
  uuidStats: {}, // Will store stats per UUID
  totalCatalogs: 0,
  catalogsWarmed: 0,
  totalPinned: 0,
  pinnedWarmed: 0,
  totalPages: 0,
  pagesFromCache: 0,
  totalItems: 0,
  duration: null,
  errors: []
};

class ComprehensiveCatalogWarmer {
  constructor() {
    this.config = WARMUP_CONFIG;
    this.stats = {
      enabled: WARMUP_CONFIG.enabled,
      lastRun: null,
      nextRun: null,
      isRunning: false,
      totalUUIDs: WARMUP_CONFIG.uuids.length,
      uuidStats: {},
      totalCatalogs: 0,
      catalogsWarmed: 0,
      totalPinned: 0,
      pinnedWarmed: 0,
      totalPages: 0,
      pagesFromCache: 0,
      totalItems: 0,
      duration: null,
      errors: []
    };
    this.isRunning = false;
    this.shouldStop = false; // Flag for graceful stop
  }

  /**
   * Request to stop warming operations gracefully
   */
  stopWarming() {
    if (this.isRunning) {
      this.shouldStop = true;
      this.log('info', 'Stop requested - will stop after current catalog');
      return { success: true, message: 'Comprehensive warming will stop after current catalog' };
    }
    return { success: true, message: 'Comprehensive warming is not currently running' };
  }

  /**
   * Check if warming should continue
   */
  shouldContinueWarming() {
    return !this.shouldStop;
  }

  /**
   * Recompute env-derived config from the live process.env. This module is
   * imported before dashboard settings are loaded from the database into
   * process.env, so the import-time WARMUP_CONFIG can be stale when values
   * are configured via the dashboard rather than env vars.
   */
  syncConfigFromEnv() {
    this.config.uuids = parseWarmupUUIDs();
    this.config.enabled = !!(process.env.CACHE_WARMUP_UUIDS || process.env.CACHE_WARMUP_UUID) && (process.env.CACHE_WARMUP_MODE || 'essential') === 'comprehensive';
    this.config.intervalHours = Math.max(12, parseFloat(process.env.CATALOG_WARMUP_INTERVAL_HOURS) || 24);
    this.config.maxPagesPerCatalog = envInt('CATALOG_WARMUP_MAX_PAGES_PER_CATALOG', 100);
    this.config.taskDelayMs = envInt('CATALOG_WARMUP_TASK_DELAY_MS', 100);
    this.config.logLevel = process.env.CATALOG_WARMUP_LOG_LEVEL || 'info';
    this.config.autoOnEpochChange = (process.env.CATALOG_WARMUP_AUTO_ON_EPOCH_CHANGE
      ?? process.env.CATALOG_WARMUP_AUTO_ON_VERSION_CHANGE) === 'true';
    this.stats.enabled = this.config.enabled;
    this.stats.totalUUIDs = this.config.uuids.length;
  }

  log(level, message) {
    const levels = ['debug', 'info', 'success', 'warn', 'error'];
    const configLevel = this.config.logLevel;
    const configLevelIndex = levels.indexOf(configLevel);
    const messageLevelIndex = levels.indexOf(level);

    if (messageLevelIndex >= configLevelIndex) {
      logger[level](message);
    }
  }

  formatNextRunTime(nextRunTime) {
    const date = new Date(nextRunTime);
    const now = Date.now();
    const diffMs = nextRunTime - now;
    const diffMinutes = Math.round(diffMs / 60000);
    const diffHours = Math.round(diffMs / 3600000);
    
    // Format local time - manually format to ensure local timezone is used
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    const localTime = `${month}/${day}/${year}, ${hours}:${minutes}:${seconds}`;
    
    // Calculate relative time
    let relativeTime;
    if (diffMinutes < 60) {
      relativeTime = `in ${diffMinutes} minute${diffMinutes !== 1 ? 's' : ''}`;
    } else if (diffHours < 24) {
      relativeTime = `in ${diffHours} hour${diffHours !== 1 ? 's' : ''}`;
    } else {
      const diffDays = Math.round(diffHours / 24);
      relativeTime = `in ${diffDays} day${diffDays !== 1 ? 's' : ''}`;
    }
    
    return `${localTime} (${relativeTime})`;
  }

  async delay(ms) {
    return sleep(ms);
  }

  async shouldWarmup() {
    try {
      const interrupted = await redis.get('catalog-warmup:in-progress');
      if (interrupted && this.config.resumeOnRestart) {
        const startedAt = new Date(parseInt(interrupted, 10)).toISOString();
        this.log('info', `A warmup started at ${startedAt} was cut short - running it again; what it reached is read back from cache`);
        return true;
      }
      await redis.del('catalog-warmup:in-progress');

      for (const uuid of this.config.uuids) {
        const lastWarmupKey = `catalog-warmup:last-run:${uuid}`;
        const lastRun = await redis.get(lastWarmupKey);

        if (!lastRun) {
          this.log('info', `No previous warmup found for UUID ${uuid} - will run`);
          return true;
        }

        const hoursSinceLastRun = (Date.now() - parseInt(lastRun)) / (1000 * 60 * 60);

        if (hoursSinceLastRun >= this.config.intervalHours) {
          this.log('info', `UUID ${uuid} last warmup was ${hoursSinceLastRun.toFixed(1)}h ago - will run`);
          return true;
        }
      }

      this.log('info', `All UUIDs warmed recently - skipping (next in ${this.config.intervalHours}h)`);
      return false;
    } catch (error) {
      this.log('error', `Failed to check warmup status: ${error.message}`);
      return true;
    }
  }

  async markWarmed(uuid, runStartedAt = null, stampSchedule = true) {
    try {
      const lastWarmupKey = `catalog-warmup:last-run:${uuid}`;
      const statsKey = `catalog-warmup:stats:${uuid}`;
      const recordedStart = typeof runStartedAt === 'number' ? runStartedAt : Date.now();

      if (stampSchedule) {
        await redis.set(lastWarmupKey, recordedStart.toString());
      }

      // Save stats for this UUID
      await redis.set(statsKey, JSON.stringify({
        catalogsWarmed: this.stats.uuidStats[uuid]?.catalogsWarmed || 0,
        totalCatalogs: this.stats.uuidStats[uuid]?.totalCatalogs || 0,
        pinnedWarmed: this.stats.uuidStats[uuid]?.pinnedWarmed || 0,
        totalPinned: this.stats.uuidStats[uuid]?.totalPinned || 0,
        totalPages: this.stats.uuidStats[uuid]?.totalPages || 0,
        totalItems: this.stats.uuidStats[uuid]?.totalItems || 0,
        duration: this.stats.uuidStats[uuid]?.duration || null,
        errors: this.stats.uuidStats[uuid]?.errors || []
      }));

      if (!stampSchedule) {
        this.log('info', `UUID ${uuid} images warmed, leaving its warmup schedule where it was`);
        return;
      }

      const nextRunTime = recordedStart + (this.config.intervalHours * 60 * 60 * 1000);
      this.stats.nextRun = new Date(nextRunTime).toISOString();
      this.log('debug', `Marked warmup complete for UUID ${uuid}, next run: ${this.formatNextRunTime(nextRunTime)}`);
    } catch (error) {
      this.log('error', `Failed to mark warmup complete for UUID ${uuid}: ${error.message}`);
    }
  }

  /**
   * Pull every catalog key in to expire just before the next warm run.
   * A key that outlives the run is handed back as a cache hit, keeps the expiry it
   * already had and dies mid-interval with nothing scheduled to refetch it. Adding a
   * catalog between runs is the usual way to end up there. TTLs are only shortened,
   * never extended, so nothing is kept alive past what it was already given.
   */
  async syncCatalogTtlToSchedule() {
    if (!redis) return { success: false, message: 'Redis is not available' };

    this.syncConfigFromEnv();

    if (!this.config.enabled) {
      return { success: false, message: 'Comprehensive catalog warming is disabled' };
    }
    if (this.isRunning) {
      return { success: false, message: 'Warmup is running, sync once it finishes' };
    }
    if (!this.config.uuids || this.config.uuids.length === 0) {
      return { success: false, message: 'CACHE_WARMUP_UUIDS is not set' };
    }

    try {
      const intervalMs = this.config.intervalHours * 60 * 60 * 1000;
      let nextRun = null;

      for (const uuid of this.config.uuids) {
        const lastRun = await redis.get(`catalog-warmup:last-run:${uuid}`);
        if (!lastRun) {
          nextRun = null;
          break;
        }
        const due = parseInt(lastRun, 10) + intervalMs;
        if (nextRun === null || due < nextRun) nextRun = due;
      }

      const msUntilNextRun = nextRun === null ? 0 : nextRun - Date.now();
      if (msUntilNextRun <= 1000) {
        return { success: false, message: 'A warm run is already due, nothing to line up' };
      }

      const targetAt = nextRun - EXPIRY_TOLERANCE_MS;
      const { getCacheEpoch } = require('./cacheEpoch');
      const pattern = `e${getCacheEpoch()}:catalog:*`;

      let scanned = 0;
      let adjusted = 0;
      let cursor = '0';

      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
        cursor = next;
        if (!keys || keys.length === 0) continue;
        scanned += keys.length;

        const ttls = await redis.pipeline(keys.map((k) => ['pttl', k])).exec();
        // Read the clock next to the reply the TTLs came back in, so the round trip
        // is not mistaken for the key expiring late.
        const readAt = Date.now();
        const pipeline = redis.pipeline();
        let queued = 0;

        keys.forEach((key, i) => {
          const pttl = ttls?.[i]?.[1];
          if (typeof pttl !== 'number' || pttl <= 0) return;
          if (readAt + pttl <= targetAt + EXPIRY_TOLERANCE_MS) return;
          pipeline.pexpireat(key, targetAt);
          queued++;
        });

        if (queued > 0) {
          await pipeline.exec();
          adjusted += queued;
        }
      } while (cursor !== '0');

      const due = this.formatNextRunTime(nextRun);
      this.log('success', `Lined up ${adjusted} of ${scanned} catalog keys to expire before the next warmup ${due}`);
      return {
        success: true,
        message: adjusted > 0
          ? `Lined up ${adjusted} of ${scanned} catalog keys to expire before the next warmup ${due}`
          : `All ${scanned} catalog keys already expire before the next warmup ${due}`,
        scanned,
        adjusted,
        nextRun: new Date(nextRun).toISOString(),
      };
    } catch (error) {
      this.log('error', `Failed to sync catalog TTLs to the schedule: ${error.message}`);
      return { success: false, message: `Failed to sync catalog TTLs: ${error.message}` };
    }
  }

  // Catalog metas are catalog-shaped (MAL's carry no cast, links or videos) and
  // already projected for the warming user, so they never go into the shared
  // meta cache. Items built through cacheWrapMetaSmart were written there, in
  // full, when the catalog was built.
  projectCatalogResult(result) {
    const projected = projectCatalogPayloadForCache(result);
    if (isEndOfList(result?.metas) && projected && typeof projected === 'object') projected.endOfList = true;
    // The page is cached as JSON, which would drop the count the source attached to the array.
    const listed = listedTotalOf(result?.metas);
    if (listed !== undefined && projected && typeof projected === 'object') projected.listed = listed;
    return projected;
  }

  // A config that takes trailers from an addon has that addon's answers kept
  // warm too, so its catalog pages need not wait on it. The titles are queued
  // and asked in the background, so a slow addon never holds up the catalogs.
  async warmTrailers(metas, config, uuid) {
    if (!usesTrailerAddon(config)) return;
    try {
      const nextRunAt = Date.now() + this.config.intervalHours * 60 * 60 * 1000;
      const queued = await queueTrailerWarm(metas, config, nextRunAt);
      if (queued) this.log('debug', `Queued ${queued} title(s) for the trailer addon (${uuid})`);
    } catch (error) {
      this.log('warn', `Trailer warming failed: ${error.message}`);
    }
  }

  async warmMALCatalog(catalogId, page, config, extraArgs) {
    const language = config.language || 'en-US';
    const { genre: genreName, type_filter } = extraArgs;
    let metas = [];

    // Replicate the exact switch case logic from index.js
    switch (catalogId) {
      case 'mal.airing': {
        const animeResults = await cacheWrapJikanApi(`mal-airing-${page}-${config.sfw}`, async () => {
          return await jikan.getAiringNow(page, config, { throwOnError: true });
        }, 24 * 60 * 60);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.upcoming': {
        const animeResults = await cacheWrapJikanApi(`mal-upcoming-${page}-${config.sfw}`, async () => {
          return await jikan.getUpcoming(page, config);
        }, 24 * 60 * 60);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.top_movies': {
        const animeResults = await cacheWrapJikanApi(`mal-top-movies-${page}-${config.sfw}`, async () => {
          return await jikan.getTopAnimeByType('movie', page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.top_series': {
        const animeResults = await cacheWrapJikanApi(`mal-top-series-${page}-${config.sfw}`, async () => {
          return await jikan.getTopAnimeByType('tv', page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.most_popular': {
        const animeResults = await cacheWrapJikanApi(`mal-most-popular-${page}-${config.sfw}`, async () => {
          return await jikan.getTopAnimeByFilter('bypopularity', page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.most_favorites': {
        const animeResults = await cacheWrapJikanApi(`mal-most-favorites-${page}-${config.sfw}`, async () => {
          return await jikan.getTopAnimeByFilter('favorite', page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.top_anime': {
        const animeResults = await cacheWrapJikanApi(`mal-top-anime-${page}-${config.sfw}`, async () => {
          return await jikan.getTopAnimeByType('anime', page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.season_top': {
        const animeResults = await cacheWrapJikanApi(`mal-season-top-${page}-${config.sfw}`, async () => {
          return await jikan.getSeasonTopRated(page, config);
        }, 24 * 60 * 60);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.season_top_new': {
        const animeResults = await cacheWrapJikanApi(`mal-season-top-new-${page}-${config.sfw}`, async () => {
          return await jikan.getSeasonTopNew(page, config);
        }, 24 * 60 * 60);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.80sDecade':
      case 'mal.90sDecade':
      case 'mal.00sDecade':
      case 'mal.10sDecade':
      case 'mal.20sDecade': {
        const decadeMap = {
          'mal.80sDecade': ['1980-01-01', '1989-12-31'],
          'mal.90sDecade': ['1990-01-01', '1999-12-31'],
          'mal.00sDecade': ['2000-01-01', '2009-12-31'],
          'mal.10sDecade': ['2010-01-01', '2019-12-31'],
          'mal.20sDecade': ['2020-01-01', '2029-12-31'],
        };
        const [startDate, endDate] = decadeMap[catalogId];
        const allAnimeGenres = await cacheWrapJikanApi('anime-genres', async () => {
          this.log('debug', 'Fetching anime genre list from Jikan...');
          return await jikan.getAnimeGenres();
        }, null);
        const genreId = genreName && genreName !== 'None' ? allAnimeGenres.find(g => g.name === genreName)?.mal_id : null;
        if (genreId !== undefined) {
          const animeResults = await cacheWrapJikanApi(`mal-${catalogId}-${page}-${genreId ?? 'all'}-${config.sfw}`, async () => {
            return await jikan.getTopAnimeByDateRange(startDate, endDate, page, genreId ?? undefined, config, { throwOnError: true });
          }, null);
          metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        }
        break;
      }

      case 'mal.genres': {
        const mediaType = type_filter || null;
        const allAnimeGenres = await cacheWrapJikanApi('anime-genres', async () => {
          this.log('debug', 'Fetching anime genre list from Jikan...');
          return await jikan.getAnimeGenres();
        }, null);
        const genreId = genreName === 'None' ? null : allAnimeGenres.find(g => g.name === (genreName || allAnimeGenres[0]?.name))?.mal_id;
        if (genreId !== undefined) {
          const animeResults = await cacheWrapJikanApi(`mal-genre-${genreId ?? 'any'}-${mediaType || 'all'}-${page}-${config.sfw}`, async () => {
            return await jikan.getAnimeByGenre(genreId, mediaType, page, config);
          }, null);
          metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        }
        break;
      }

      case 'mal.studios': {
        if (genreName) {
          this.log('debug', `Fetching anime for MAL studio: ${genreName}`);
          const studios = await cacheWrapJikanApi('mal-studios', () => jikan.getStudios(100), null);
          const selectedStudio = studios.find(studio => {
            const defaultTitle = studio.titles.find(t => t.type === 'Default');
            return defaultTitle && defaultTitle.title === genreName;
          });

          if (selectedStudio) {
            const studioId = selectedStudio.mal_id;
            const animeResults = await cacheWrapJikanApi(`mal-studio-${studioId}-${page}-${config.sfw}`, async () => {
              return await jikan.getAnimeByStudio(studioId, page);
            }, null);
            metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
          } else {
            this.log('warn', `Could not find a MAL ID for studio name: ${genreName}`);
          }
        }
        break;
      }

      case 'mal.schedule': {
        const dayOfWeek = genreName || 'Monday';
        const animeResults = await cacheWrapJikanApi(`mal-schedule-${dayOfWeek}-${page}-${config.sfw}`, async () => {
          return await jikan.getAiringSchedule(dayOfWeek, page, config, { throwOnError: true });
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      case 'mal.seasons': {
        let seasonString = genreName;

        // If no season specified, calculate current season based on today's date
        if (!seasonString) {
          const currentDate = new Date();
          const currentYear = currentDate.getFullYear();
          const currentMonth = currentDate.getMonth(); // 0-11

          let currentSeason;
          if (currentMonth <= 2) currentSeason = 'Winter';
          else if (currentMonth <= 5) currentSeason = 'Spring';
          else if (currentMonth <= 8) currentSeason = 'Summer';
          else currentSeason = 'Fall';

          seasonString = `${currentSeason} ${currentYear}`;
        }

        const parts = seasonString.split(' ');
        const season = parts[0].toLowerCase();
        const year = parseInt(parts[1]);
        const animeResults = await cacheWrapJikanApi(`mal-season-${year}-${season}-${page}-${config.sfw}`, async () => {
          return await jikan.getAnimeBySeason(year, season, page, config);
        }, null);
        metas = await parseAnimeCatalogMetaBatch(animeResults, config, language, true);
        break;
      }

      default:
        this.log('warn', `Unknown MAL catalog: ${catalogId}`);
        break;
    }

    return { metas };
  }

  async warmCatalog(catalog, config, uuid, genreOverride = null) {
    if (!uuid) {
      throw new Error('UUID is required for catalog warming');
    }
    
    // Set current catalog config for per-catalog settings (like enableRatingPosters)
    config._currentCatalogConfig = catalog;
    
    const catalogId = catalog.id;
    const genreValue = genreOverride ?? await hiddenCatalogGenre(config, uuid, catalogId, catalog.type);

    this.log('debug', `Starting to warm catalog: ${catalogId} with UUID: ${uuid}${genreValue ? ` (with genre=${genreValue})` : ''}`);

    if (catalogId.startsWith('stremthru.') || catalogId.startsWith('custom.')) {
      return await this.warmExternalAddonCatalog(catalogId, catalog, genreValue, config, uuid);
    }

    let currentPage = 1;
    let totalItems = 0;
    const maxPages = this.config.maxPagesPerCatalog;

    while (currentPage <= maxPages) {
      try {
        // Construct extraArgs with page instead of skip
        const extraArgs = {};
        if (currentPage > 1) extraArgs.page = currentPage;
        if (genreValue) extraArgs.genre = genreValue;
        const catalogConfig = config.catalogs?.find(c => c.id === catalogId && c.type === catalog.type);
        applyCatalogKeyArgs(extraArgs, catalogId, catalogConfig, config);
        await applyCatalogKeyStamps(extraArgs, catalogId, catalogConfig, config);

          const derivedPage = currentPage;
          const actualType = catalog.type;
          const catalogKey = `${catalogId}:${actualType}:${stableStringify(extraArgs || {})}`;

          // A page built here still has its episodes, which the cached page drops, so their thumbnails warm from it.
          let built = null;
          const keep = (fullResult) => {
            built = fullResult;
            return this.projectCatalogResult(fullResult);
          };
          const result = await cacheWrapCatalog(uuid, catalogKey, async () => {
          if (WARMER_MAL_CATALOGS.has(catalogId)) {
            const configWithUUID = { ...config, userUUID: uuid };
            const fullResult = await this.warmMALCatalog(catalogId, derivedPage, configWithUUID, extraArgs);
            return keep(fullResult);
          } else if (catalogId === 'tmdb.trending') {
            // Special handling for tmdb.trending - call getTrending directly
            if (!uuid) {
              throw new Error(`UUID is required for catalog ${catalogId}`);
            }
            const configWithUUID = { ...config, userUUID: uuid };
            const { getTrending } = require('./getTrending');
            const fullResult = await getTrending(catalog.type, config.language, derivedPage, extraArgs.genre || null, configWithUUID, uuid, true);
            return keep(fullResult);
          } else if (catalogId === 'tvmaze.schedule') {
            const configWithUUID = { ...config, userUUID: uuid };
            const fullResult = await getTvmazeScheduleCatalog({
              date: extraArgs.date,
              country: extraArgs.genre || '',
              page: derivedPage,
              pageSize: 20,
              language: config.language || 'en-US',
              config: configWithUUID,
              userUUID: uuid,
              includeVideos: true,
              enableErrorCaching: false,
              maxRetries: 1,
            });
            return keep(fullResult);
          } else {
            // Everything else goes through getCatalog
            if (!uuid) {
              throw new Error(`UUID is required for catalog ${catalogId}`);
            }
            // Add userUUID to config object for parseStremThruItems
            const configWithUUID = { ...config, userUUID: uuid };
            const { getCatalog } = require('./getCatalog');
            const fullResult = await getCatalog(catalog.type, config.language, derivedPage, catalogId, extraArgs.genre || null, configWithUUID, uuid, true);
            return keep(fullResult);
          }
          }, {
            enableErrorCaching: false,
            maxRetries: 1,
            config,
            onHit: () => {
              this.stats.pagesFromCache++;
              if (this.stats.uuidStats[uuid]) this.stats.uuidStats[uuid].pagesFromCache++;
            },
          });

          const rawMetaCount = result?.metas?.length || 0;

          if (rawMetaCount > 0) {
            imageWarmQueue.offer(collectWarmupTargets(built?.metas ?? result.metas, config, catalog.type));
            await this.warmTrailers(built?.metas ?? result.metas, config, uuid);
          }

          if (rawMetaCount === 0) {
            this.log('debug', `Catalog ${catalogId}${genreValue ? ' (genre: '+genreValue+')' : ''} complete at page ${currentPage}`);
            break;
          }

          totalItems += rawMetaCount;
          currentPage++;

          await this.delay(this.config.taskDelayMs);
      } catch (error) {
          this.log('error', `Error warming ${catalogId}${genreValue ? ' (genre: '+genreValue+')' : ''} page ${currentPage}: ${error.message}`);
          this.stats.uuidStats[uuid]?.errors.push({ catalog: catalogId, page: currentPage, error: error.message });
          break;
      }
    }

    return { pages: currentPage - 1, items: totalItems };
  }

  async warmExternalAddonCatalog(catalogId, catalog, genreValue, config, uuid) {
    const configWithUUID = { ...config, userUUID: uuid };
    const { getCatalog } = require('./getCatalog');
    const maxPages = this.config.maxPagesPerCatalog;
    let currentSkip = 0;
    let pagesWarmed = 0;
    let totalItems = 0;

    while (pagesWarmed < maxPages) {
      try {
        const fullResult = await getCatalog(catalog.type, config.language, 1, catalogId, genreValue || null, configWithUUID, uuid, true, currentSkip);
        const result = this.projectCatalogResult(fullResult);

        const rawMetaCount = result?.metas?.length || 0;

        if (rawMetaCount > 0) {
          imageWarmQueue.offer(collectWarmupTargets(fullResult.metas, config, catalog.type));
          await this.warmTrailers(fullResult.metas, config, uuid);
        }

        if (rawMetaCount === 0) {
          this.log('debug', `Catalog ${catalogId}${genreValue ? ' (genre: '+genreValue+')' : ''} complete at skip=${currentSkip}`);
          break;
        }

        totalItems += rawMetaCount;
        pagesWarmed++;

        const cursorKey = `catalog-cursor:${uuid}:${catalogId}:${catalog.type}:${genreValue || 'all'}`;
        const raw = await redis.get(cursorKey);
        if (raw) {
          const cursor = JSON.parse(raw);
          currentSkip = cursor.served;
        } else {
          break;
        }

        await this.delay(this.config.taskDelayMs);
      } catch (error) {
        this.log('error', `Error warming ${catalogId}${genreValue ? ' (genre: '+genreValue+')' : ''} at skip=${currentSkip}: ${error.message}`);
        break;
      }
    }

    return { pages: pagesWarmed, items: totalItems };
  }

  async runWarmup(force = false, options = {}) {
    const { imagesOnly = false } = options;

    if (this.isRunning) {
      this.log('warn', 'Warmup already running, skipping');
      return false;
    }

    this.syncConfigFromEnv();

    if (!this.config.enabled) {
      this.log('debug', 'Catalog warming is disabled');
      return false;
    }

    if (!this.config.uuids || this.config.uuids.length === 0) {
      this.log('error', 'Cannot run comprehensive warmup: CACHE_WARMUP_UUIDS is not set');
      return false;
    }

    // Check if we should run (skip if force is true)
    if (!force) {
      const shouldRun = await this.shouldWarmup();
      if (!shouldRun) {
        return false;
      }
    } else if (imagesOnly) {
      this.log('info', 'Image warm requested - catalogs are read back from cache and the schedule is left alone');
    } else {
      this.log('info', 'Force restart requested - bypassing interval check');
    }

    const window = runWindow('CATALOG_WARMUP');
    if ((!force || options.respectWindow) && !insideWindow(window)) {
      this.log('info', `Outside warming hours (${window.text}); waiting for them`);
      return null;
    }

    // Reset stop flag at start
    this.shouldStop = false;
    imageWarmQueue.resetStats();
    resetTrailerWarm();
    this.isRunning = true;
    this.stats.isRunning = true;
    this.stats.totalUUIDs = this.config.uuids.length;
    const startTime = Date.now();

    if (!imagesOnly) await redis.set('catalog-warmup:in-progress', Date.now().toString());

    try {
      this.log('success', `Starting comprehensive catalog warmup for ${this.config.uuids.length} UUID(s)...`);

      // Reset overall stats for this run (don't accumulate from previous runs)
      const userConfigs = {};
      let grandTotalCatalogs = 0;
      let grandTotalPinned = 0;
      for (const uuid of this.config.uuids) {
        try {
          const config = await database.getUserConfig(uuid);
          if (config) {
            const allCatalogs = config.catalogs || [];
            const mergedChildIds = new Set();
            for (const c of allCatalogs) {
              if (c.enabled && c.source === 'merged' && c.metadata?.mergedSources) {
                for (const src of c.metadata.mergedSources) {
                  mergedChildIds.add(`${src.catalogId}:${src.catalogType}`);
                }
              }
            }
            const skipIds = new Set(['trakt.upnext', 'mdblist.upnext', 'publicmetadb.upnext', 'simkl.upnext', 'simkl.upnext.anime', 'tmdb.favorites', 'tmdb.watchlist']);
            const { isRecommendationCatalog } = require('../utils/recommendations/catalog');
            const enabledCatalogs = allCatalogs.filter(c =>
              c.source !== 'merged' && !skipIds.has(c.id) && !isRecommendationCatalog(c.id) && !c.id.startsWith('aiom.watchlist.') && !c.metadata?.accountOwner &&
              c.cacheTTL !== 0 && (jikan.isJikanEnabled() || !jikan.isJikanCatalogId(c.id)) &&
              (c.enabled || mergedChildIds.has(`${c.id}:${c.type}`))
            );
            const pinned = pinnedCollectionTasks(config, enabledCatalogs);
            const tasks = [
              ...enabledCatalogs.map(catalog => ({ catalog, genre: null })),
              ...pinned,
            ];
            userConfigs[uuid] = { config, tasks };
            grandTotalCatalogs += enabledCatalogs.length;
            grandTotalPinned += pinned.length;
            
            // Initialize UUID stats container
            this.stats.uuidStats[uuid] = {
              totalCatalogs: enabledCatalogs.length,
              catalogsWarmed: 0,
              totalPinned: pinned.length,
              pinnedWarmed: 0,
              totalPages: 0,
              pagesFromCache: 0,
              totalItems: 0,
              duration: null,
              errors: []
            };
          }
        } catch (error) {
          this.log('error', `Failed to load config for pre-calc UUID ${uuid}: ${error.message}`);
        }
      }

      this.stats.totalCatalogs = grandTotalCatalogs;
      this.stats.catalogsWarmed = 0;
      this.stats.totalPinned = grandTotalPinned;
      this.stats.pinnedWarmed = 0;
      this.stats.totalPages = 0;
      this.stats.pagesFromCache = 0;
      this.stats.totalItems = 0;
      this.stats.errors = [];

      // Process each UUID sequentially
      for (const uuid of this.config.uuids) {
        if (!this.shouldContinueWarming()) {
          this.log('info', 'Stop requested - stopping warmup');
          break;
        }
        
        const userData = userConfigs[uuid];
        if (!userData) {
          this.stats.errors.push({ uuid, error: 'Config not found during processing' });
          continue;
        }

        const freshConfig = await loadConfigFromDatabase(uuid);
        const tasks = userData.tasks;
        const config = freshConfig;

        await runWithRequestContext(uuid, async () => {
        const stampSchedule = !imagesOnly;
        const uuidStartTime = Date.now();
        // Published before the first catalog so the run's own writes anchor on it.
        if (stampSchedule) {
          await markWarmRunStarted(uuid, uuidStartTime);
        }
        try {
          this.log('info', `Processing UUID: ${uuid} (${tasks.filter(t => !t.genre).length} catalogs, ${tasks.filter(t => t.genre).length} collection genres)`);

          let uuidWarmingInterrupted = false;
          for (const { catalog, genre } of tasks) {
            if (!this.shouldContinueWarming()) {
              this.log('info', 'Stop requested - stopping catalog warming');
              uuidWarmingInterrupted = true;
              break;
            }

            try {
              this.log('info', `Warming catalog: ${catalog.id} (${catalog.name}) for UUID ${uuid}`);
              this.stats.uuidStats[uuid].currentCatalog = catalog.name || catalog.id;
              const result = await this.warmCatalog(catalog, config, uuid, genre);

              // Update Instance Stats (UUID)
              const counter = genre ? 'pinnedWarmed' : 'catalogsWarmed';
              this.stats.uuidStats[uuid][counter]++;
              this.stats.uuidStats[uuid].totalPages += result.pages;
              this.stats.uuidStats[uuid].totalItems += result.items;

              // Update Global Stats
              this.stats[counter]++;
              this.stats.totalPages += result.pages;
              this.stats.totalItems += result.items;

              this.log('success', `✓ ${catalog.id}${genre ? ` (${genre})` : ''}: ${result.pages} pages, ${result.items} items`);
            } catch (error) {
              this.log('error', `✗ ${catalog.id}: ${error.message}`);
              this.stats.uuidStats[uuid].errors.push({ catalog: catalog.id, error: error.message });
            }
          }

          delete this.stats.uuidStats[uuid].currentCatalog;
          const uuidDuration = Date.now() - uuidStartTime;
          this.stats.uuidStats[uuid].duration = `${Math.floor(uuidDuration / 60000)}m ${Math.floor((uuidDuration % 60000) / 1000)}s`;

          if (!uuidWarmingInterrupted) {
            await this.markWarmed(uuid, uuidStartTime, stampSchedule);
            this.log('success', `UUID ${uuid} complete: ${this.stats.uuidStats[uuid].catalogsWarmed}/${this.stats.uuidStats[uuid].totalCatalogs} catalogs, ${this.stats.uuidStats[uuid].pinnedWarmed}/${this.stats.uuidStats[uuid].totalPinned} collection genres, ${this.stats.uuidStats[uuid].totalPages} pages, ${this.stats.uuidStats[uuid].totalItems} items in ${this.stats.uuidStats[uuid].duration}`);
          } else {
            this.log('warn', `UUID ${uuid} interrupted: ${this.stats.uuidStats[uuid].catalogsWarmed}/${this.stats.uuidStats[uuid].totalCatalogs} catalogs warmed before stop`);
          }
        } catch (error) {
          this.log('error', `Failed to process UUID ${uuid}: ${error.message}`);
          this.stats.errors.push({ uuid, error: error.message });
        } finally {
          if (stampSchedule) {
            await markWarmRunFinished(uuid);
          }
        }
        });
      }

      // Calculate overall duration
      const overallDuration = Date.now() - startTime;
      this.stats.duration = `${Math.floor(overallDuration / 60000)}m ${Math.floor((overallDuration % 60000) / 1000)}s`;
      this.stats.lastRun = new Date(startTime).toISOString();

      const stoppedEarly = this.shouldStop;
      const cachedPages = this.stats.pagesFromCache ? ` (${this.stats.pagesFromCache} already cached)` : '';
      this.log('success', `Warmup ${stoppedEarly ? 'stopped' : 'complete'}! Processed ${this.config.uuids.length} UUID(s), warmed ${this.stats.catalogsWarmed}/${this.stats.totalCatalogs} catalogs and ${this.stats.pinnedWarmed}/${this.stats.totalPinned} collection genres, ${this.stats.totalPages} pages${cachedPages}, ${this.stats.totalItems} items in ${this.stats.duration}`);

      const trailerStats = trailerWarmStats();
      if (trailerStats.queued > 0) {
        const skipped = trailerStats.skipped ? `, ${trailerStats.skipped} skipped after the addon stopped answering` : '';
        this.log('info', `Trailer warming: ${trailerStats.queued} due, ${trailerStats.fetched} fetched, ${trailerStats.unanswered} unanswered${skipped}, ${trailerStats.outstanding} still queued`);
      }

      const imageStats = imageWarmQueue.getStats();
      if (imageStats.depth > 0) {
        this.log('info', `Image warming: ${imageStats.depth} queued, ${imageStats.warmed} warmed, ${imageStats.skipped} already cached`);
      }
      
      if (imagesOnly) {
        this.log('info', `Schedule unchanged, still due ${this.stats.nextRun ? this.formatNextRunTime(new Date(this.stats.nextRun).getTime()) : 'on the next check'}`);
        return true;
      }

      const intervalMs = this.config.intervalHours * 60 * 60 * 1000;
      const nextRunTime = startTime + intervalMs;
      this.stats.nextRun = new Date(nextRunTime).toISOString();
      this.log('info', `Next warmup scheduled for ${this.formatNextRunTime(nextRunTime)}`);

      return true;
    } catch (error) {
      this.log('error', `Warmup failed: ${error.message}`);
      this.stats.errors.push({ global: error.message });
      return false;
    } finally {
      this.isRunning = false;
      this.stats.isRunning = false;
      this.shouldStop = false; // Reset stop flag
      await redis.del('catalog-warmup:in-progress').catch(() => {});
    }
  }

  async checkEpochAndWarmIfNeeded() {
    if (!this.config.autoOnEpochChange) {
      return false;
    }

    const { getCacheEpoch } = require('./cacheEpoch');
    const currentEpoch = String(getCacheEpoch());
    const epochKey = 'catalog-warmup:last-epoch';

    try {
      const lastEpoch = await redis.get(epochKey);

      if (lastEpoch && lastEpoch !== currentEpoch) {
        this.log('success', `Cache epoch changed from ${lastEpoch} to ${currentEpoch} - triggering automatic warmup`);
        const warmupCompleted = await this.runWarmup(true, { respectWindow: true });

        if (warmupCompleted) {
          await redis.set(epochKey, currentEpoch);
          this.log('success', `Epoch change warmup completed. Updated stored epoch to ${currentEpoch}`);
          return true;
        } else {
          this.log('warn', 'Epoch change warmup was skipped or failed');
          return warmupCompleted;
        }
      } else if (!lastEpoch) {
        await redis.set(epochKey, currentEpoch);
        this.log('info', `Storing initial cache epoch: ${currentEpoch}`);
      }

      return false;
    } catch (error) {
      this.log('error', `Error checking cache epoch: ${error.message}`);
      return false;
    }
  }

  async startBackgroundWarming() {
    this.syncConfigFromEnv();

    if (!process.env.CACHE_WARMUP_UUIDS && !process.env.CACHE_WARMUP_UUID) {
      this.log('info', 'Comprehensive catalog warming disabled - CACHE_WARMUP_UUIDS not set');
      return;
    }

    if (!this.config.enabled) {
      this.log('info', 'Comprehensive catalog warming disabled (CACHE_WARMUP_MODE is not set to "comprehensive")');
      this.log('info', 'Set CACHE_WARMUP_MODE=comprehensive to enable');
      return;
    }

    this.log('success', `Comprehensive catalog warming enabled for ${this.config.uuids.length} UUID(s): ${this.config.uuids.join(', ')}`);
    this.log('info', `Interval: ${this.config.intervalHours}h, Initial delay: ${this.config.initialDelaySeconds}s`);
    
    if (this.config.autoOnEpochChange) {
      this.log('info', 'Auto-warmup on cache epoch change: enabled');
    }

    // The image cache index is rebuilt from disk in the background at startup.
    // Until it lands, isCachedFresh() reports false for entries that are in fact
    // on disk, so warming now would re-download art we already have.
    const imageStore = require('./posterCache/store.js');
    const waitedFrom = Date.now();
    await imageStore.whenIndexed();
    this.log('info', `Image cache index ready after ${Date.now() - waitedFrom}ms; starting warmup`);

    const epochWarmupRan = await this.checkEpochAndWarmIfNeeded();
    
    // If version warmup ran, we still want to schedule the next regular warmup
    // Calculate next run time based on the earliest UUID that needs warming
    let earliestNextRun = null;
    for (const uuid of this.config.uuids) {
      const lastWarmupKey = `catalog-warmup:last-run:${uuid}`;
      const lastRun = await redis.get(lastWarmupKey);
      if (lastRun) {
        const lastRunTime = parseInt(lastRun);
        const nextRunTime = lastRunTime + (this.config.intervalHours * 60 * 60 * 1000);
        if (!earliestNextRun || nextRunTime < earliestNextRun) {
          earliestNextRun = nextRunTime;
          this.stats.lastRun = new Date(lastRunTime).toISOString();
        }
      }
    }
    
    if (earliestNextRun) {
      this.stats.nextRun = new Date(earliestNextRun).toISOString();
    }

    if (!epochWarmupRan) {
      await this.delay(this.config.initialDelaySeconds * 1000);
    }

    // Schedule warmup with proper sequencing
    await this.scheduleNextWarmup();
  }

  async scheduleNextWarmup() {
    // Run warmup and schedule the next one after it completes
    this.log('info', 'Starting warmup cycle...');
    let didRun = await this.checkEpochAndWarmIfNeeded();
    if (didRun === false) didRun = await this.runWarmup();
    const heldByWindow = didRun === null;
    
    // nextRun is already updated by runWarmup() if it executed
    // Calculate delay until next scheduled run
    const MIN_RETRY_DELAY_MS = 60 * 1000;
    let delayMs;
    let nextCheck;
    if (this.stats.nextRun) {
      // Calculate delay based on the scheduled nextRun time
      const nextRunTime = new Date(this.stats.nextRun).getTime();
      const now = Date.now();
      delayMs = Math.max(MIN_RETRY_DELAY_MS, nextRunTime - now);
      
      const delayMinutes = Math.round(delayMs / 60000);
      nextCheck = `Next check scheduled in ${delayMinutes} minutes`;
    } else {
      // Fallback to interval if nextRun is not set
      delayMs = this.config.intervalHours * 60 * 60 * 1000;
      nextCheck = `Next check scheduled in ${this.config.intervalHours} hours`;
    }
    
    const untilWindow = msUntilWindow(runWindow('CATALOG_WARMUP'));
    const waitForWindow = untilWindow > 0 && (!this.stats.nextRun || untilWindow > delayMs);
    if (heldByWindow || (!didRun && waitForWindow)) {
      delayMs = Math.max(MIN_RETRY_DELAY_MS, untilWindow);
      nextCheck = `Next check when warming hours open, in ${Math.round(delayMs / 60000)} minutes`;
    } else if (!didRun && delayMs < MIN_RETRY_DELAY_MS) {
      delayMs = MIN_RETRY_DELAY_MS;
      nextCheck = 'Warmup skipped - retrying in 1 minute';
    }
    this.log('info', nextCheck);
    
    // Schedule the next check based on calculated delay
    setTimeout(async () => {
      await this.scheduleNextWarmup();
    }, delayMs);
  }

  async getStats() {
    this.syncConfigFromEnv();
    try {
      // Only load persisted stats if we don't have current stats (i.e., at startup)
      if (!this.stats || this.stats.totalCatalogs === 0) {
        // Load stats for each UUID
        for (const uuid of this.config.uuids) {
          const statsKey = `catalog-warmup:stats:${uuid}`;
          const persistedStats = await redis.get(statsKey);
          
          if (persistedStats) {
            const parsedStats = JSON.parse(persistedStats);
            this.stats.uuidStats[uuid] = parsedStats;
          }
        }
        
        // Aggregate totals from per-UUID stats
        let totalCatalogs = 0;
        let catalogsWarmed = 0;
        let totalPinned = 0;
        let pinnedWarmed = 0;
        let totalPages = 0;
        let totalItems = 0;
        
        for (const uuid of this.config.uuids) {
          const uuidStats = this.stats.uuidStats[uuid];
          if (uuidStats) {
            totalCatalogs += uuidStats.totalCatalogs || 0;
            catalogsWarmed += uuidStats.catalogsWarmed || 0;
            totalPinned += uuidStats.totalPinned || 0;
            pinnedWarmed += uuidStats.pinnedWarmed || 0;
            totalPages += uuidStats.totalPages || 0;
            totalItems += uuidStats.totalItems || 0;
          }
        }
        
        this.stats.totalCatalogs = totalCatalogs;
        this.stats.catalogsWarmed = catalogsWarmed;
        this.stats.totalPinned = totalPinned;
        this.stats.pinnedWarmed = pinnedWarmed;
        this.stats.totalPages = totalPages;
        this.stats.totalItems = totalItems;
      }
      
      // Recalculate nextRun if not set or if it has passed
      if (!this.stats.nextRun || new Date(this.stats.nextRun) < new Date()) {
        let earliestNextRun = null;
        let latestLastRun = null;
        
        for (const uuid of this.config.uuids) {
          const lastWarmupKey = `catalog-warmup:last-run:${uuid}`;
          const lastRun = await redis.get(lastWarmupKey);
          
          if (lastRun) {
            const lastRunTime = parseInt(lastRun);
            const nextRunTime = lastRunTime + (this.config.intervalHours * 60 * 60 * 1000);
            
            if (!earliestNextRun || nextRunTime < earliestNextRun) {
              earliestNextRun = nextRunTime;
            }
            
            if (!latestLastRun || lastRunTime > latestLastRun) {
              latestLastRun = lastRunTime;
            }
          }
        }
        
        if (earliestNextRun) {
          this.stats.nextRun = new Date(earliestNextRun).toISOString();
        }
        
        if (latestLastRun) {
          this.stats.lastRun = new Date(latestLastRun).toISOString();
        }
      }
    } catch (error) {
      this.log('error', `Failed to load persisted stats: ${error.message}`);
    }
    
    return {
      ...this.stats,
      config: {
        uuids: this.config.uuids,
        intervalHours: this.config.intervalHours,
        maxPagesPerCatalog: this.config.maxPagesPerCatalog,
        resumeOnRestart: this.config.resumeOnRestart
      }
    };
  }
}

// Singleton instance
const warmer = new ComprehensiveCatalogWarmer();

// Export functions
function startComprehensiveCatalogWarming() {
  return warmer.startBackgroundWarming();
}

async function getWarmupStats() {
  return await warmer.getStats();
}

function forceRestartWarmup() {
  return warmer.runWarmup(true);
}

function forceWarmImages() {
  return warmer.runWarmup(true, { imagesOnly: true });
}

function syncCatalogTtlToSchedule() {
  return warmer.syncCatalogTtlToSchedule();
}

function stopComprehensiveWarming() {
  return warmer.stopWarming();
}

module.exports = {
  startComprehensiveCatalogWarming,
  getWarmupStats,
  forceRestartWarmup,
  forceWarmImages,
  syncCatalogTtlToSchedule,
  stopComprehensiveWarming
};
