// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
require("dotenv").config();
import { getGenreList } from "./getGenreList.js";
import { stampListedAt } from "../utils/listedAt";
import { getLanguages } from "./getLanguages.js";
import { fetchMDBListItems, parseMDBListItems, fetchMDBListBatchMediaInfo, fetchMDBListUpNext, parseMDBListUpNextItems, usesMdblistExternalItemsEndpoint, supportsMdblistScoreFilters, ownListOf } from "../utils/mdbList.js";
import { fetchStremThruCatalog, parseStremThruItems } from "../utils/stremthru.js";
import { upstreamArtModeOf } from "../utils/upstreamArt.js";
import { fetchTraktWatchlistItems, fetchTraktFavoritesItems, fetchTraktRecommendationsItems, fetchTraktListItems, fetchTraktListItemsById, parseTraktItems, fetchTraktMostFavoritedItems, fetchTraktCalendarShows, fetchTraktSearchItems, getTraktAccessToken, fetchTraktUpNextEpisodes, fetchTraktUnwatchedEpisodes, fetchTraktTrendingItems, fetchTraktPopularItems, fetchTraktAnticipatedItems } from "../utils/traktUtils.js";
import { fetchSimklTrendingItems, fetchSimklRecipeItems, fetchSimklWatchlistItems, sortSimklItemsByRelease, sortSimklItemsByActivity, fetchSimklUpNextItems, parseSimklItems, parseSimklUpNextItems, getSimklToken, fetchSimklCalendarItems, fetchSimklGenreItems, fetchSimklDvdReleases, fetchSimklListPage } from "../utils/simklUtils.js";
import { fetchLetterboxdList, parseLetterboxdItems, getLetterboxdGenreIdByName, hasUsableId, isPartialLetterboxdList } from "../utils/letterboxdUtils.js";
import { getFlixPatrolMetas } from "../utils/flixpatrolUtils.js";
import { fetchResume, parseResumeItems, fetchListPage, parseListItems, fetchPickItems, parsePickItems, publicMetaDBListType, publicMetaDBListId, WATCHLIST_CATALOG_ID } from "../utils/publicmetadbUtils.js";
import { mapWithLimit } from "../utils/concurrency.js";
import { envInt } from '../utils/envNumber';
import { MERGED_CATALOG_MODE, mergeModeOf } from './collectionBuilder/mergeModes';
import { sourceFilterOptions, sourceForFilter } from './collectionBuilder/mergeSourceFilter';
const anilist = require('./anilist');
const idMapper = require('./id-mapper');
import { createHash } from 'crypto';
import { accountOwner, ownTokenId, servesCatalog, viewerConfigFor } from './accounts';
import * as jikan from "./mal.js"
import * as Utils from '../utils/parseProps.js';
import CATALOG_TYPES from "../static/catalog-types.json";
import * as moviedb from "./getTmdb.js";
import * as tvdb from './tvdb.js';
import { to3LetterCode, to3LetterCountryCode } from './language-map.js';
import { resolveAllIds } from './id-resolver.js';
import { cacheWrapTvdbApi, cacheWrap, cacheWrapCatalog, cacheWrapAniListCatalog, cacheWrapJikanApi, cacheWrapGlobal, classifyResultAllowEmpty, stableStringify, CATALOG_TTL } from './getCache.js';
import { applyCatalogKeyArgs, applyCatalogKeyStamps, hiddenCatalogGenre } from './catalogKeyArgs.js';
import { endOfList, ofPartialList, pageMarks, PARTIAL_LIST_TTL, withListedByType, withListedTotal } from './catalogPagination';
import { isMovieLensExploreId } from './movielensCatalogIds';
import { getTVDBContentRatingId } from '../utils/tvdbContentRating.js';
import { tmdbCertificationFilter } from '../utils/ageRating';
import { getMeta } from './getMeta.js';
import { fetchLumiereList, lumiereApiBase, lumiereListOf } from '../utils/lumiereLists.js';
const { getSetting }: any = require('./settingsService');
const { resolveSeriesRuntime }: any = require('./tmdbSeriesRuntime');
import { resolveDynamicTmdbDiscoverParams } from './tmdbDiscoverDateTokens.js';
import { roundRobinInterleaveTagged, mergedDedupKey, filterMetasByGenre, normalizeGenreKey } from '../utils/mergedCatalog.js';
const { getTvmazeScheduleCatalog } = require('./tvmazeScheduleCatalog');
const { getServerWatchlistCatalog, isServerWatchlistCatalog } = require('./serverWatchlist');
const { getHandpickedCatalog } = require('./handpicked/catalog');
const { isHandpickedCatalog } = require('./handpicked/types');
const movielens = require('./movielens');

const consola = require('consola');
const database = require('./database.js');
import redis from './redisClient.js';

const logger = consola.withTag('Catalog');
import { cacheWrapMetaSmart, readCatalogItemsPage } from './getCache.js';
import { isMissingDiscoverCatalog } from './discoverCatalogSignature';
// @ts-ignore
import { anilistListAccess, getAnilistAccessToken } from '../utils/anilistUtils';
import { anilistRequiresAuth } from '../utils/anilistAccess';
import { withResolvedSeason } from './animeSeason';
import { UserConfig } from '../types/index.js';

const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';
const TVDB_IMAGE_BASE = 'https://artworks.thetvdb.com';

/** MAL and AniList media status values, mapped to the labels Jikan uses in meta. */
const ANIME_STATUS_LABELS: Record<string, string> = {
  finished_airing: 'Finished Airing',
  currently_airing: 'Currently Airing',
  not_yet_aired: 'Not yet aired',
  FINISHED: 'Finished Airing',
  RELEASING: 'Currently Airing',
  NOT_YET_RELEASED: 'Not yet aired',
  HIATUS: 'Currently Airing',
};

const host = process.env.HOST_NAME?.startsWith('http')
    ? process.env.HOST_NAME
    : `https://${process.env.HOST_NAME}`;

async function getCatalog(type: string, language: string, page: number, id: string, genre: string, config: UserConfig, userUUID: string, includeVideos: boolean = false, skip?: number): Promise<{ metas: any[] }> {
  try {
    if (isMissingDiscoverCatalog(config.catalogs, id, type)) {
      logger.debug(`Discover list ${id} (${type}) is not in this config`);
      return { metas: [] };
    }
    if (id === 'tvdb.collections') {
      logger.debug(`Fetching TVDB collections catalog: ${id}`);
      const metas = await getTvdbCollectionsCatalog(type, id, page, language, config);
      return { metas };
    }
    if (id.startsWith('tvdb.discover.')) {
      logger.debug(`Routing to TVDB discover catalog handler for id: ${id}`);
      const tvdbDiscoverResults = await getTvdbDiscoverCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: tvdbDiscoverResults };
    }
    if (id.startsWith('tvdb.list.')) {
      logger.debug(`Routing to TVDB list catalog handler for id: ${id}`);
      const tvdbListResults = await getTvdbListCatalog(type, id, page, language, config, userUUID, includeVideos);
      return { metas: tvdbListResults };
    }
    if (id.startsWith('tvdb.') && !id.startsWith('tvdb.collection.')) {
      logger.debug(`Routing to TVDB catalog handler for id: ${id}`);
      const tvdbResults = await getTvdbCatalog(type, id, genre, page, language, config, id === 'tvdb.trending', includeVideos);
      return { metas: tvdbResults };
    } 
    else if (id.startsWith('tmdb.') || id.startsWith('mdblist.') || id.startsWith('streaming.')) {
      logger.debug(`Routing to TMDB/MDBList catalog handler for id: ${id}`);
      const tmdbResults = await getTmdbAndMdbListCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: tmdbResults };
    }
    else if (id.startsWith('stremthru.')) {
      logger.debug(`Routing to External Addon catalog handler for id: ${id}`);
      const stremthruResults = await getExternalAddonCatalog(type, id, genre, page, language, config, userUUID, includeVideos, skip);
      return { metas: stremthruResults };
    }
    else if (id.startsWith('custom.')) {
      logger.debug(`Routing to External Addon catalog handler for id: ${id}`);
      const customResults = await getExternalAddonCatalog(type, id, genre, page, language, config, userUUID, includeVideos, skip);
      return { metas: customResults };
    }
    else if (id.startsWith('trakt.')) {
      logger.debug(`Routing to Trakt catalog handler for id: ${id}`);
      const traktResults = await getTraktCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: traktResults };
    }
    else if (jikan.isJikanCatalogId(id) && !jikan.isJikanEnabled()) {
      return { metas: [] };
    }
    else if (id.startsWith('mal.discover.')) {
      logger.debug(`Routing to MAL discover catalog handler for id: ${id}`);
      const malDiscoverResults = await getMalDiscoverCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: malDiscoverResults };
    }
    else if (id.startsWith('mal.userlist.') || id === 'mal.suggestions') {
      logger.debug(`Routing to MAL user list catalog handler for id: ${id}`);
      const malUserListResults = await getMalUserListCatalog(type, id, page, language, config, userUUID);
      return { metas: malUserListResults };
    }
    else if (id.startsWith('mal.')) {
      logger.debug(`Routing to MAL catalog handler for id: ${id}`);
      const malResults = await getMalCatalog(type, id, genre, page, language, config);
      return { metas: malResults };
    }
    else if (id === 'tvmaze.schedule') {
      logger.debug(`Routing to TVMaze schedule catalog handler`);
      const tvmazeResults = await getTvmazeScheduleHandler(genre, page, language, config, userUUID);
      return { metas: tvmazeResults };
    }
    else if (id.startsWith('anilist.discover.')) {
     logger.debug(`Routing to AniList discover catalog handler for id: ${id}`);
     const anilistDiscoverResults = await getAniListDiscoverCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
     return { metas: anilistDiscoverResults };
    }
    else if (id.startsWith('anilist.')) {
      logger.debug(`Routing to AniList catalog handler for id: ${id}`);
      const anilistResults = await getAniListCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: anilistResults };
    }
    else if (id.startsWith('letterboxd.')) {
      logger.debug(`Routing to Letterboxd catalog handler for id: ${id}`);
      const letterboxdResults = await getLetterboxdCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: letterboxdResults };
    }
    else if (id.startsWith('simkl.')) {
      logger.debug(`Routing to Simkl catalog handler for id: ${id}`);
      const simklResults = await getSimklCatalog(type, id, genre, page, language, config, userUUID, includeVideos, skip);
      return { metas: simklResults };
    }
    else if (id.startsWith('recommendations.')) {
      logger.debug(`Routing to recommendation handler for id: ${id}`);
      const { getRecommendationCatalog }: any = require('../utils/recommendations/catalog');
      const picks = await getRecommendationCatalog(type, id, page, config, userUUID);
      return { metas: picks };
    }
    else if (isHandpickedCatalog(id)) {
      return { metas: await getHandpickedCatalog(id, page, config, userUUID) };
    }
    else if (id.startsWith('movielens.')) {
      logger.debug(`Routing to MovieLens catalog handler for id: ${id}`);
      const movieLensResults = await getMovieLensCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: movieLensResults };
    }
    else if (id.startsWith('flixpatrol.')) {
      logger.debug(`Routing to FlixPatrol catalog handler for id: ${id}`);
      const flixpatrolResults = await getFlixPatrolCatalog(type, id, genre, page, language, config, userUUID, includeVideos);
      return { metas: flixpatrolResults };
    }
    else if (id.startsWith('lumiere.')) {
      logger.debug(`Routing to LumiereDB catalog handler for id: ${id}`);
      const lumiereResults = await getLumiereCatalog(type, id, genre, page, language, config, includeVideos);
      return { metas: lumiereResults };
    }
    else if (id.startsWith('publicmetadb.')) {
      logger.debug(`Routing to PublicMetaDB catalog handler for id: ${id}`);
      const pmdbResults = await getPublicMetaDBCatalog(type, id, page, language, config, userUUID);
      return { metas: pmdbResults };
    }
    else if (isServerWatchlistCatalog(id)) {
      return { metas: await getServerWatchlistCatalog(id, type, page, config, userUUID) };
    }
    else if (id.startsWith('merged.')) {
      logger.debug(`Routing to Merged catalog handler for id: ${id}`);
      const mergedResults = await getMergedCatalog(
        type, id, genre, page, language, config, userUUID, includeVideos, skip
      );
      return { metas: mergedResults };
    }

    else {
      logger.warn(`Received request for unknown catalog prefix: ${id}`);
      return { metas: [] };
    }
  } catch (error: any) {
    const errorLine = error.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`Error in getCatalog router for id=${id}, type=${type}: ${error.message}`);
    logger.error(`Error at: ${errorLine}`);
    logger.error(`Full stack trace:`, error.stack);
    return { metas: [] };
  }
}


/**
 * Get MAL discover catalog items.
 * Handles 'mal.discover.*' catalog IDs created by the builder dialog.
 * Reads the discover params from the catalog's metadata and calls jikan.fetchDiscover().
 */
async function getMalDiscoverCatalog(
  type: string,
  catalogId: string,
  genreName: string | null,
  page: number,
  language: string,
  config: any, // UserConfig
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    logger.info(`[MAL Discover] Fetching catalog: ${catalogId}, Page: ${page}`);

    const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId);
    const discoverMetadata = catalogConfig?.metadata?.discover || {};
    const rawParams = { ...(discoverMetadata?.params || {}) };
    const customCacheTTL = catalogConfig?.cacheTTL ?? null;

    let seasonCacheSuffix = '';
    if (rawParams.season) {
      let resolvedSeason = rawParams.season;
      let resolvedYear = rawParams.seasonYear;
      if (resolvedSeason === 'CURRENT') {
        const now = new Date();
        const month = now.getUTCMonth() + 1;
        if (month >= 4 && month <= 6) resolvedSeason = 'SPRING';
        else if (month >= 7 && month <= 9) resolvedSeason = 'SUMMER';
        else if (month >= 10 && month <= 12) resolvedSeason = 'FALL';
        else resolvedSeason = 'WINTER';
        resolvedYear = now.getUTCFullYear();
      }
      seasonCacheSuffix = `-${resolvedSeason}${resolvedYear || ''}`;
    }

    if (genreName && genreName.toLowerCase() !== 'none') {
      const allAnimeGenres = await cacheWrapJikanApi('anime-genres', async () => {
        return await jikan.getAnimeGenres();
      }, null);

      const selectedGenre = allAnimeGenres.find(
        (g: any) => g.name.toLowerCase() === genreName.toLowerCase()
      );

      if (selectedGenre) {
        const genreId = String(selectedGenre.mal_id);
        const existing = rawParams.genres ? String(rawParams.genres).split(',').map((s: string) => s.trim()) : [];
        if (!existing.includes(genreId)) {
          existing.push(genreId);
        }
        rawParams.genres = existing.join(',');
      }
    }

    const response = await cacheWrapJikanApi(
      `mal-discover-${catalogId}-page${page}-genre${genreName || 'All'}${seasonCacheSuffix}${customCacheTTL !== null ? `-ttl${customCacheTTL}` : ''}`,
      async () => jikan.fetchDiscover(rawParams, page),
      customCacheTTL ?? 30 * 60
    );

    if (!response?.items || response.items.length === 0) {
      logger.info(`[MAL Discover] No results for ${catalogId} at page ${page}`);
      return [];
    }

    // Convert Jikan anime objects to the format expected by resolveMALItemsToMetas
    // Jikan returns full anime objects with mal_id, title, images, etc.
    // We need to map them through the existing MAL-to-Stremio meta resolver.
    const metas = await Utils.parseAnimeCatalogMetaBatch(
      response.items, config, language
    );

    logger.success(`[MAL Discover] Processed ${metas.length} items for ${catalogId} (page ${page})`);
    return metas;
  } catch (err: any) {
    logger.error(`[MAL Discover] Error processing catalog ${catalogId}: ${err.message}`);
    return [];
  }
}

async function getMalCatalog(
  type: string,
  catalogId: string,
  genre: string | null,
  page: number,
  language: string,
  config: UserConfig
): Promise<any[]> {
  const decadeMap: Record<string, [string, string]> = {
    'mal.80sDecade': ['1980-01-01', '1989-12-31'],
    'mal.90sDecade': ['1990-01-01', '1999-12-31'],
    'mal.00sDecade': ['2000-01-01', '2009-12-31'],
    'mal.10sDecade': ['2010-01-01', '2019-12-31'],
    'mal.20sDecade': ['2020-01-01', '2029-12-31'],
  };

  let animeResults: any[] = [];

  if (catalogId === 'mal.airing') {
    animeResults = await cacheWrapJikanApi(`mal-airing-${page}-${config.sfw}`, async () => {
      return await jikan.getAiringNow(page, config);
    }, 24 * 60 * 60);
  } else if (catalogId === 'mal.upcoming') {
    animeResults = await cacheWrapJikanApi(`mal-upcoming-${page}-${config.sfw}`, async () => {
      return await jikan.getUpcoming(page, config);
    }, 24 * 60 * 60);
  } else if (catalogId === 'mal.top_movies') {
    animeResults = await cacheWrapJikanApi(`mal-top-movies-${page}-${config.sfw}`, async () => {
      return await jikan.getTopAnimeByType('movie', page, config);
    }, null);
  } else if (catalogId === 'mal.top_series') {
    animeResults = await cacheWrapJikanApi(`mal-top-series-${page}-${config.sfw}`, async () => {
      return await jikan.getTopAnimeByType('tv', page, config);
    }, null);
  } else if (catalogId === 'mal.most_popular') {
    animeResults = await cacheWrapJikanApi(`mal-most-popular-${page}-${config.sfw}`, async () => {
      return await jikan.getTopAnimeByFilter('bypopularity', page, config);
    }, null);
  } else if (catalogId === 'mal.most_favorites') {
    animeResults = await cacheWrapJikanApi(`mal-most-favorites-${page}-${config.sfw}`, async () => {
      return await jikan.getTopAnimeByFilter('favorite', page, config);
    }, null);
  } else if (catalogId === 'mal.top_anime') {
    animeResults = await cacheWrapJikanApi(`mal-top-anime-${page}-${config.sfw}`, async () => {
      return await jikan.getTopAnimeByType('anime', page, config);
    }, null);
  } else if (catalogId === 'mal.season_top') {
    animeResults = await cacheWrapJikanApi(`mal-season-top-${page}-${config.sfw}`, async () => {
      return await jikan.getSeasonTopRated(page, config);
    }, 24 * 60 * 60);
  } else if (catalogId === 'mal.season_top_new') {
    animeResults = await cacheWrapJikanApi(`mal-season-top-new-${page}-${config.sfw}`, async () => {
      return await jikan.getSeasonTopNew(page, config);
    }, 24 * 60 * 60);
  } else if (decadeMap[catalogId]) {
    const [startDate, endDate] = decadeMap[catalogId];
    const allAnimeGenres = await cacheWrapJikanApi('anime-genres', async () => {
      return await jikan.getAnimeGenres();
    }, null);
    const genreId = genre && genre !== 'None' ? allAnimeGenres.find((g: any) => g.name === genre)?.mal_id : null;
    if (genreId !== undefined) {
      animeResults = await cacheWrapJikanApi(`mal-${catalogId}-${page}-${genreId ?? 'all'}-${config.sfw}`, async () => {
        return await jikan.getTopAnimeByDateRange(startDate, endDate, page, genreId ?? undefined, config);
      }, null);
    }
  } else if (catalogId === 'mal.genres') {
    const mediaType = null;
    const allAnimeGenres = await cacheWrapJikanApi('anime-genres', async () => {
      return await jikan.getAnimeGenres();
    }, null);
    const genreId = genre === 'None' ? null : allAnimeGenres.find((g: any) => g.name === (genre || allAnimeGenres[0]?.name))?.mal_id;
    if (genreId !== undefined) {
      animeResults = await cacheWrapJikanApi(`mal-genre-${genreId ?? 'any'}-${mediaType || 'all'}-${page}-${config.sfw}`, async () => {
        return await jikan.getAnimeByGenre(genreId, mediaType, page, config);
      }, null);
    }
  } else if (catalogId === 'mal.studios') {
    if (genre) {
      const studios = await cacheWrapJikanApi('mal-studios', () => jikan.getStudios(100), null);
      const selectedStudio = studios.find((studio: any) => {
        const defaultTitle = studio.titles.find((t: any) => t.type === 'Default');
        return defaultTitle && defaultTitle.title === genre;
      });
      if (selectedStudio) {
        const studioId = selectedStudio.mal_id;
        animeResults = await cacheWrapJikanApi(`mal-studio-${studioId}-${page}-${config.sfw}`, async () => {
          return await jikan.getAnimeByStudio(studioId, page);
        }, null);
      }
    }
  } else if (catalogId === 'mal.schedule') {
    const dayOfWeek = genre || 'Monday';
    animeResults = await cacheWrapJikanApi(`mal-schedule-${dayOfWeek}-${page}-${config.sfw}`, async () => {
      return await jikan.getAiringSchedule(dayOfWeek, page, config);
    }, null);
  } else if (catalogId === 'mal.seasons') {
    let seasonString = genre ? decodeURIComponent(genre) : null;
    if (!seasonString) {
      const currentDate = new Date();
      const currentYear = currentDate.getFullYear();
      const currentMonth = currentDate.getMonth();
      let currentSeason: string;
      if (currentMonth <= 2) currentSeason = 'Winter';
      else if (currentMonth <= 5) currentSeason = 'Spring';
      else if (currentMonth <= 8) currentSeason = 'Summer';
      else currentSeason = 'Fall';
      seasonString = `${currentSeason} ${currentYear}`;
    }
    const parts = seasonString.split(' ');
    const season = parts[0].toLowerCase();
    const year = parseInt(parts[1]);
    animeResults = await cacheWrapJikanApi(`mal-season-${year}-${season}-${page}-${config.sfw}`, async () => {
      return await jikan.getAnimeBySeason(year, season, page, config);
    }, null);
  } else {
    logger.warn(`[MAL] Unknown catalog id: ${catalogId}`);
    return [];
  }

  return await Utils.parseAnimeCatalogMetaBatch(animeResults, config, language);
}

async function getTvmazeScheduleHandler(
  genre: string | null,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string
): Promise<any[]> {
  const tz = config.timezone || process.env.TZ || 'UTC';
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const date = formatter.format(new Date());
  const country = genre && genre !== 'None' ? genre.toUpperCase() : '';
  const pageSize = 20;

  const result = await getTvmazeScheduleCatalog({
    date,
    country,
    page,
    pageSize,
    language,
    config,
    userUUID,
    includeVideos: false,
    enableErrorCaching: true,
    maxRetries: 2,
  });
  return result.metas;
}

/**
 * Get AniList discover catalog items.
 * Handles 'anilist.discover.*' catalog IDs created by the builder dialog.
 * Reads the discover params from the catalog's metadata and calls anilist.fetchDiscover().
 */
async function getAniListDiscoverCatalog(
  type: string,
  catalogId: string,
  genre: string | null,
  page: number,
  language: string,
  config: any, // UserConfig
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    logger.info(`[AniList Discover] Fetching catalog: ${catalogId}, Page: ${page}`);

    const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId);
    const discoverMetadata = catalogConfig?.metadata?.discover || {};
    const rawParams = { ...withResolvedSeason(discoverMetadata?.params || {}) };
    const customCacheTTL = catalogConfig?.cacheTTL ?? null;
    const pageSize = 50;

    if (genre && genre.toLowerCase() !== 'none') {
      if (rawParams.genre_in) {
        const existing = typeof rawParams.genre_in === 'string'
          ? rawParams.genre_in.split(',').map((g: string) => g.trim())
          : Array.isArray(rawParams.genre_in) ? [...rawParams.genre_in] : [];
        if (!existing.some((g: string) => g.toLowerCase() === genre.toLowerCase())) {
          existing.push(genre);
        }
        rawParams.genre_in = existing.join(',');
      } else {
        rawParams.genre_in = genre;
      }
    }

    // Fetch from AniList API with caching
    const cacheKeySuffix = `${catalogId}:${stableStringify(rawParams)}`;
    const accessToken = await getAnilistAccessToken(config);
    const response = await cacheWrapAniListCatalog(
      'discover',
      cacheKeySuffix,
      page,
      async () => anilist.fetchDiscover(rawParams, page, pageSize, accessToken),
      customCacheTTL,
      { enableErrorCaching: anilistRequiresAuth() ? !!accessToken : true }
    );

    // Handle cached error responses
    if (response && (response as any).error) {
      logger.warn(`[AniList Discover] Cached error for ${catalogId}: ${(response as any).message}`);
      return [];
    }

    if (!response?.items || response.items.length === 0) {
      logger.info(`[AniList Discover] No results for ${catalogId} at page ${page}`);
      return [];
    }

    // Resolve AniList media IDs to Stremio meta objects
    // (reuses the existing resolveAniListItemsToMetas function)
    const metas = await resolveAniListItemsToMetas(
      response.items, type, language, config, userUUID, includeVideos
    );

    logger.success(`[AniList Discover] Processed ${metas.length} items for ${catalogId} (page ${page})`);
    return metas;
  } catch (err: any) {
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[AniList Discover] Error processing catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    return [];
  }
}

async function getTvdbCatalog(type: string, catalogId: string, genreName: string, page: number, language: string, config: UserConfig, isTrending: boolean, includeVideos: boolean = false): Promise<any[]> {
  logger.debug(`Fetching TVDB catalog: ${catalogId}, Genre: ${genreName}, Page: ${page}`);
  
  // Cache the raw TVDB API response using a cache key that doesn't include page
  const cacheKey = `tvdb-filter:${type}:${genreName}:${language}:${isTrending}`;
  
  const allTvdbGenres = await getGenreList('tvdb', language, type as "movie" | "series", config);
  logger.debug(`TVDB genres fetched: ${allTvdbGenres.length} genres available`);
  
  const genre = allTvdbGenres.find(g => g.name === genreName);
  logger.debug(`Genre lookup for "${genreName}":`, genre ? `Found ID ${genre.id}` : 'NOT FOUND');
  
  const langParts = language.split('-');
  const langCode2 = langParts[0];
  const countryCode2 = langParts[1] || langCode2; 
  const countryCode3 = to3LetterCountryCode(countryCode2);
  const tvdbContentRatingId = getTVDBContentRatingId(config.ageRating as string, countryCode3, type === 'movie' ? 'movie' : 'episode');
  
  const params: any = {
    country:'usa',
    lang: 'eng',
    sort: 'score'
  };

  if (tvdbContentRatingId) {
    logger.debug(`Using TVDB content rating ID ${tvdbContentRatingId} for TVDB filter`);
    params.contentRating = tvdbContentRatingId;
  }

  if (genre) {
    params.genre = genre.id;
    logger.debug(`Using genre ID ${genre.id} for TVDB filter`);
  } else {
    logger.warn(`No genre found for "${genreName}", proceeding without genre filter`);
  }
  
  const tvdbType = type === 'movie' ? 'movies' : 'series';
  if(tvdbType === 'series'){
    params.sortType = 'desc';
  }
  if(tvdbType === 'movies'){
    params.status = 5;
  }
  
  logger.debug(`TVDB filter params:`, JSON.stringify(params));
  
  // Use cacheWrapTvdbApi to cache the raw API response
  const results = await cacheWrapTvdbApi(cacheKey, async () => {
    if (isTrending) {
      const currentYear = new Date().getFullYear();
      const lastYear = currentYear - 1;
      
      // Fetch both years in parallel
      const [currentYearResults, lastYearResults] = await Promise.all([
        tvdb.filter(tvdbType, { ...params, year: currentYear }, config),
        tvdb.filter(tvdbType, { ...params, year: lastYear }, config)
      ]);

      // Combine results
      const combined = [...(currentYearResults || []), ...(lastYearResults || [])];
      
      // Simple deduplication just in case
      const seen = new Set();
      return combined.filter(item => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    } else {
      // Standard behavior for genres/search
      return await tvdb.filter(tvdbType, params, config);
    }
  });
  
  logger.debug(`TVDB filter results: ${results ? results.length : 0} items returned`);
  
  if (!results || results.length === 0) {
    logger.warn(`No results from TVDB filter, returning empty array`);
    return [];
  }

  let filteredResults = results;

  if (isTrending && type === 'series') {
    const now = new Date();
    const nextWeek = new Date();
    nextWeek.setDate(now.getDate() + 7);

    filteredResults = results.filter((item: any) => {
      if (!item.firstAired) return false;
      
      const firstAired = new Date(item.firstAired);
      return firstAired <= nextWeek;
    });
    
    logger.debug(`[TVDB Trending] Filtered ${results.length} -> ${filteredResults.length} series based on air date`);
  }

  // Sort results by score (highest first)
  const sortedResults = filteredResults.sort((a: any, b: any) => b.score - a.score);
  
  // Apply client-side pagination
  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
  const startIndex = (page - 1) * pageSize;
  const endIndex = startIndex + pageSize;
  const paginatedResults = sortedResults.slice(startIndex, endIndex);

  logger.debug(`Pagination: page ${page}, showing items ${startIndex + 1}-${Math.min(endIndex, sortedResults.length)} of ${sortedResults.length} total results`);

  const metas = await Promise.all(paginatedResults.map(async (item: any) => {
    const tvdbId = item.id;
    if (!tvdbId) return null;
    
    let stremioId = `tvdb:${tvdbId}`;
    
    const result = await cacheWrapMetaSmart(config.userUUID || '', stremioId, async () => {
      return await getMeta(type, language, stremioId, config, config.userUUID || '', includeVideos);
    }, undefined, {enableErrorCaching: true, maxRetries: 2, config}, type as any, includeVideos);
    
    if (result && result.meta) {
      return result.meta;
    }
    return null;
  }));

  let validMetas = metas.filter(meta => meta !== null);
  validMetas.sort((a, b) => new Date(b.released).getTime() - new Date(a.released).getTime());
  
  return validMetas;
}

function tvdbCollectionDetails(collectionId: number | string, config: UserConfig): Promise<any> {
  return cacheWrapTvdbApi(`collection-extended:${collectionId}`, () => tvdb.getCollectionDetails(String(collectionId), config));
}

function servesAsCollection(extended: any): boolean {
  return !!extended?.name && Array.isArray(extended.entities) && extended.entities.some((e: any) => e.movieId);
}

async function servedCollectionIds(tvdbPage: number, config: UserConfig): Promise<number[] | null> {
  const collections = await cacheWrapTvdbApi(`collections-list:${tvdbPage}`, () => tvdb.getCollectionsList(config, tvdbPage));
  if (!collections || !collections.length) return null;

  const details = () => Promise.all(collections.map((col: any) => tvdbCollectionDetails(col.id, config)));
  const pick = (found: any[]) => collections.filter((_: any, i: number) => servesAsCollection(found[i])).map((col: any) => col.id);
  const complete = await cacheWrapTvdbApi(`collections-served:${tvdbPage}`, async () => {
    const found = await details();
    return found.some((d) => !d) ? null : pick(found);
  });
  return complete ?? pick(await details());
}

async function getTvdbCollectionsCatalog(type: string, id: string, page: number, language: string, config: UserConfig): Promise<any[]> {
  if (id !== 'tvdb.collections') return [];
  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
  const start = Math.max(0, (page - 1) * pageSize);

  const picked: number[] = [];
  let before = 0;
  for (let tvdbPage = 0; picked.length < pageSize; tvdbPage++) {
    const ids = await servedCollectionIds(tvdbPage, config);
    if (ids === null) break;
    if (before + ids.length > start) {
      const from = Math.max(0, start - before);
      picked.push(...ids.slice(from, from + pageSize - picked.length));
    }
    before += ids.length;
  }
  if (!picked.length) return [];

  const langCode3 = await to3LetterCode(language, config);
  const metas = await Promise.all(picked.map(async (collectionId) => {
    const extended = await tvdbCollectionDetails(collectionId, config);
    if (!servesAsCollection(extended)) return null;
    const translation = await tvdb.getCollectionTranslations(String(collectionId), langCode3, config);
    const poster = extended.image ? (extended.image.startsWith('http') ? extended.image : `${TVDB_IMAGE_BASE}${extended.image}`) : undefined;
    return {
      id: `tvdbc:${collectionId}`,
      type: 'movie', // Collections are movies only
      name: translation?.name || extended.name,
      poster,
      description: translation?.overview || extended.overview,
      year: extended.year || null,
      collection: {}
    };
  }));
  return metas.filter(Boolean);
}

async function getTvdbListCatalog(type: string, id: string, page: number, language: string, config: UserConfig, userUUID: string, includeVideos: boolean = false): Promise<any[]> {
  const match = id.match(/^tvdb\.list\.(\d+)(?:\.(movies|series))?$/);
  if (!match) {
    logger.warn(`[TVDB List] Unrecognized catalog id ${id}`);
    return [];
  }
  const listId = match[1];
  const suffix = match[2];

  const catalogConfig = config.catalogs?.find(c => c.id === id && c.type === type)
    || config.catalogs?.find(c => c.id === id);
  const configuredType = suffix
    ? (suffix === 'movies' ? 'movie' : 'series')
    : (catalogConfig?.type || type);

  const details = await tvdb.getCollectionDetails(listId, config);
  const entities = Array.isArray(details?.entities) ? [...details.entities] : [];
  if (!entities.length) {
    logger.info(`[TVDB List] List ${listId} has no entries`);
    return [];
  }
  entities.sort((a: any, b: any) => (a.order || 0) - (b.order || 0));

  const wantsMovies = configuredType === 'movie' || configuredType === 'all';
  const wantsSeries = configuredType === 'series' || configuredType === 'all';
  const selected = entities.filter((e: any) => (e.movieId && wantsMovies) || (e.seriesId && wantsSeries));

  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
  const listPage = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
  const startIndex = Math.max(0, (listPage - 1) * pageSize);
  const pageEntities = selected.slice(startIndex, startIndex + pageSize);
  if (!pageEntities.length) return [];

  const metas = await Promise.all(pageEntities.map(async (entity: any) => {
    const entityType = entity.movieId ? 'movie' : 'series';
    const stremioId = `tvdb:${entity.movieId || entity.seriesId}`;
    try {
      const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
        return await getMeta(entityType, language, stremioId, config, userUUID, includeVideos);
      }, undefined, { enableErrorCaching: true, maxRetries: 2, config }, entityType as any, includeVideos);
      return result?.meta || null;
    } catch (error: any) {
      logger.warn(`[TVDB List] Failed to get meta for ${stremioId}: ${error.message}`);
      return null;
    }
  }));

  const validMetas = metas.filter(meta => meta !== null);
  logger.success(`[TVDB List] Processed ${validMetas.length} items for ${id} (page ${listPage})`);
  return validMetas;
}

async function getTvdbDiscoverCatalog(
  type: string,
  id: string,
  genreName: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  logger.info(`[TVDB Discover] Fetching custom catalog: ${id}, Type: ${type}, Page: ${page}`);

  const catalogConfig = config.catalogs?.find(c => c.id === id && c.type === type)
    || config.catalogs?.find(c => c.id === id);

  if (!catalogConfig) {
    logger.warn(`[TVDB Discover] Catalog configuration not found for ${id}`);
    return [];
  }

  const isMovieCatalog = type === 'movie';
  const isSeriesCatalog = type === 'series';

  if (!isMovieCatalog && !isSeriesCatalog) {
    logger.warn(`[TVDB Discover] Unsupported type for discover catalog: ${type}`);
    return [];
  }

  const discoverMetadata = catalogConfig?.metadata?.discover || {};
  const rawParams = discoverMetadata?.params || catalogConfig?.metadata?.discoverParams || {};
  let genre;
  if(genreName && genreName.toLowerCase() !== 'none'){
    const allTvdbGenres = await getGenreList('tvdb', language, type as "movie" | "series", config);
    logger.debug(`TVDB genres fetched: ${allTvdbGenres.length} genres available`);
    
    genre = allTvdbGenres.find(g => g.name === genreName);
    logger.debug(`Genre lookup for "${genreName}":`, genre ? `Found ID ${genre.id}` : 'NOT FOUND');
  }
  const parameters = await sanitizeTvdbDiscoverParams(
    rawParams,
    language,
    type as 'movie' | 'series',
    config
  );
  if(genre){
    parameters.genre = genre.id
  }

  const tvdbType = isMovieCatalog ? 'movies' : 'series';
  const discoverPage = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');

  try {
    const response = await tvdb.filter(tvdbType, parameters, config);
    if (!Array.isArray(response) || response.length === 0) {
      logger.info(`[TVDB Discover] No results for ${id} at page ${discoverPage}`);
      return [];
    }

    const startIndex = Math.max(0, (discoverPage - 1) * pageSize);
    const endIndex = startIndex + pageSize;
    const paginatedResults = response.slice(startIndex, endIndex);

    const metas = await Promise.all(paginatedResults.map(async (item: any) => {
      const tvdbId = item?.id;
      if (!tvdbId) return null;

      const stremioId = `tvdb:${tvdbId}`;
      const metaType = isMovieCatalog ? 'movie' : 'series';

      try {
        const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
          return await getMeta(metaType, language, stremioId, config, userUUID, includeVideos);
        }, undefined, { enableErrorCaching: true, maxRetries: 2, config }, metaType as any, includeVideos);

        if (result && result.meta) {
          return result.meta;
        }
      } catch (error: any) {
        logger.warn(`[TVDB Discover] Failed to get meta for ${stremioId}: ${error.message}`);
      }

      return null;
    }));

    const validMetas = metas.filter(meta => meta !== null);
    logger.success(`[TVDB Discover] Processed ${validMetas.length} items for ${id}`);
    return validMetas;
  } catch (error: any) {
    logger.error(`[TVDB Discover] Error fetching catalog ${id}: ${error.message}`);
    return [];
  }
}

async function getTmdbAndMdbListCatalog(type: string, id: string, genre: string, page: number, language: string, config: UserConfig, userUUID: string, includeVideos: boolean = false): Promise<any[]> {
  if (id.startsWith("mdblist.")) {
    logger.info(`Fetching MDBList catalog: ${id}, Genre: ${genre}, Page: ${page}`);
    const catalogConfig = config.catalogs?.find(c => c.id === id);

    // Handle MDBList Discover catalogs (dynamic filter-based)
    if (id.startsWith('mdblist.discover.')) {
      const apiKey = config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '';
      if (!apiKey) {
        logger.warn('[MDBList Discover] Missing API key');
        return [];
      }

      const discoverParams = catalogConfig?.metadata?.discover?.params || {};
      const params: Record<string, string | number | boolean> = { ...discoverParams };

      // Override genre if user selected one at request time
      if (genre && genre.toLowerCase() !== 'none') {
        const { convertGenreToSlug } = await import('../utils/mdbList.js');
        params.genre = await convertGenreToSlug(genre, apiKey);
      }

      const mediaType = type === 'movie' ? 'movie' : 'show';
      const { fetchMDBListCatalog } = await import('../utils/mdbList.js');
      const response = await fetchMDBListCatalog(mediaType, apiKey, page, params, catalogConfig?.cacheTTL);

      // Catalog endpoint returns a different shape than list items:
      // { title, year, score, type, ids: { imdbid, tmdbid, traktid, ... } }
      // parseMDBListItems expects: { id (tmdb), imdb_id, tvdb_id, mediatype }
      const normalizedItems = response.items.map((item: any) => ({
        ...item,
        id: item.ids?.tmdbid || item.id,
        imdb_id: item.ids?.imdbid || item.imdb_id,
        tvdb_id: item.ids?.tvdbid || item.tvdb_id,
        mediatype: item.type === 'movie' ? 'movie' : item.type === 'show' ? 'show' : mediaType,
      }));

      let metas = await parseMDBListItems(normalizedItems, type, language, config, includeVideos);
      return metas;
    }

    // Handle MDBList Up Next catalog
    if (id === 'mdblist.upnext') {
      // MDBList Up Next catalog - only supports series type
      if (type !== 'series') {
        logger.info(`MDBList Up Next: Type ${type} requested, returning empty (only series supported)`);
        return [];
      }
      
      const upNextStart = Date.now();
      logger.info(`[MDBList Up Next] Starting catalog fetch (page: ${page})`);
      
      const apiKey = config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '';
      if (!apiKey) {
        logger.warn('[MDBList Up Next] Missing API key');
        return [];
      }
      
      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
      // Ensure page is a number
      const pageNum = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
      const hideUnreleased = catalogConfig?.metadata?.hideUnreleased;
      const response = await fetchMDBListUpNext(apiKey, pageNum, pageSize, hideUnreleased);
      
      // Early exit for empty pages beyond list end
      if (!response.hasMore && (!response.items || response.items.length === 0)) {
        logger.info(`[MDBList Up Next] No more items at page ${pageNum}`);
        return [];
      }
      
      if (!response.items || response.items.length === 0) {
        logger.info(`[MDBList Up Next] No items found for page ${pageNum}`);
        return [];
      }
      
      const totalTime = Date.now() - upNextStart;
      logger.info(`[MDBList Up Next] Fetched ${response.items.length} items in ${totalTime}ms`);
      
      // Get useShowPoster setting from catalog config
      const useShowPoster = catalogConfig?.metadata?.useShowPosterForUpNext || false;
      logger.debug(`[MDBList Up Next] useShowPosterForUpNext = ${useShowPoster}`);
      
      const parseStart = Date.now();
      let metas = await parseMDBListUpNextItems(response.items, language, config, includeVideos, useShowPoster);
      const parseTime = Date.now() - parseStart;
      logger.info(`[MDBList Up Next] parseMDBListUpNextItems took ${parseTime}ms for ${response.items.length} items`);
      
      logger.success(`[MDBList Up Next] Processed ${metas.length} items`);
      return metas;
    }
    
    if (usesMdblistExternalItemsEndpoint(catalogConfig)) {
      logger.info(`Fetching MDBList list from sourceUrl: ${catalogConfig.sourceUrl}`);

      const sort = catalogConfig?.sort === 'default' ? undefined : catalogConfig?.sort;
      const order = catalogConfig?.sort === 'default' ? undefined : catalogConfig?.order;
      const unified = catalogConfig.type === 'all';
      const filterScoreMin = catalogConfig?.filter_score_min;
      const filterScoreMax = catalogConfig?.filter_score_max;

      const { convertGenreToSlug, fetchMDBListExternalItems } = await import('../utils/mdbList.js');
      const genreSlug = await convertGenreToSlug(genre, config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '');

      const response = await fetchMDBListExternalItems(
        catalogConfig.sourceUrl,
        config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '',
        language,
        page,
        sort,
        order,
        genreSlug,
        type,
        unified,
        filterScoreMin,
        filterScoreMax,
        catalogConfig?.cacheTTL
      );

      if (response.hasMore === false && response.items.length === 0) return endOfList();
      let metas = await parseMDBListItems(response.items, type, language, config, includeVideos);

      return metas;
    }

    const sort = catalogConfig?.sort === 'default' ? undefined : catalogConfig?.sort;
    const order = catalogConfig?.sort === 'default' ? undefined : catalogConfig?.order;
    logger.debug(`MDBList sorting - sort: ${sort}, order: ${order}`);
    
    // Convert genre title to slug format for MDBList API (using the mapping from API)
    const { convertGenreToSlug } = await import('../utils/mdbList');
    const genreSlug = await convertGenreToSlug(genre, config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '');
    if (genreSlug !== genre) {
      logger.debug(`Converted genre "${genre}" to slug "${genreSlug}"`);
    }
    
    let listId: string;
    let unified: boolean | undefined;
    let mediaTypeFilter: string | undefined;
    
    const ownList = ownListOf(id);
    // The server's own key would answer with the operator's favorites.
    if (ownList?.listId === 'favorites' && !config.apiKeys?.mdblist) return endOfList();
    if (ownList) {
      listId = ownList.listId;
      unified = !ownList.mediaType;
      mediaTypeFilter = ownList.mediaType;
    } else if (id.startsWith('mdblist.recommended.')) {
      const parts = id.split('.');
      listId = `recommended/${parts[2]}`;
      unified = true;
      if (parts[3] === 'movies') mediaTypeFilter = 'movie';
      else if (parts[3] === 'series') mediaTypeFilter = 'show';
    } else if (id.startsWith('mdblist.official.')) {
      const parts = id.split('.');
      listId = `official/${parts[2]}`;
      unified = true;
      if (parts[3] === 'movies') mediaTypeFilter = 'movie';
      else if (parts[3] === 'series') mediaTypeFilter = 'show';
    } else {
      // Regular MDBList catalog
      listId = id.split(".")[1];
      if (!catalogConfig?.sourceUrl) {
        unified = true;
      } else {
      unified = catalogConfig?.type === 'all' || false;
      }
    }
    
    const scoreFiltersAllowed = supportsMdblistScoreFilters(catalogConfig);
    const response = await fetchMDBListItems(
      listId,
      config.apiKeys?.mdblist || process.env.MDBLIST_API_KEY || process.env.BUILT_IN_MDBLIST_API_KEY || '',
      language,
      page,
      sort,
      order,
      genreSlug,
      unified,
      type,
      catalogConfig?.cacheTTL,
      scoreFiltersAllowed ? catalogConfig?.filter_score_min : undefined,
      scoreFiltersAllowed ? catalogConfig?.filter_score_max : undefined,
      mediaTypeFilter,
      ownList?.onlyAnime ? 'only' : ownList?.listId === 'favorites' && catalogConfig?.metadata?.excludeAnime ? 'exclude' : undefined
    );
    
    // Smart pagination handling
    if (listId === 'watchlist') {
      // For watchlist, we only have hasMore information
      const itemInfo = `${response.items.length} items`;
      const statusInfo = response.hasMore ? 'more available' : 'end reached';
      
      logger.debug(`MDBList watchlist pagination - page ${page}, ${itemInfo}, ${statusInfo}`);
      
      // Early exit for empty pages beyond list end
      if (response.hasMore === false && response.items.length === 0) {
        logger.debug(`MDBList watchlist early exit - no more items at page ${page}`);
        return endOfList();
      }
    } else if (response.totalItems !== undefined && response.totalPages !== undefined) {
      const pageInfo = `page ${page}/${response.totalPages}`;
      const itemInfo = `${response.items.length} items`;
      const totalInfo = `${response.totalItems} total`;
      const statusInfo = response.hasMore ? 'more available' : 'end reached';
      
      logger.debug(`MDBList smart pagination - ${pageInfo}, ${itemInfo}, ${totalInfo}, ${statusInfo}`);
      
      // Early exit for empty pages beyond list end
      if (response.hasMore === false && response.items.length === 0) {
        logger.debug(`MDBList early exit - no more items for list ${listId} at page ${page}`);
        return endOfList();
      }
      
      // Performance warning for large offsets
      if (page > 50) {
        logger.warn(`MDBList performance warning - requesting page ${page} (offset ${(page - 1) * (parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20)}) for list ${listId}`);
      }
    }
    
    let metas = await parseMDBListItems(response.items, type, language, config, includeVideos);
    if (listId === 'watchlist') {
      metas = stampListedAt(metas, response.items, (item: any) => ({ imdb: item?.imdb_id, tmdb: item?.id, tvdb: item?.tvdb_id }), (item: any) => item?.watchlist_at);
    }

    // A split catalog serves one type's share of a count that covers both.
    if (unified !== false) withListedTotal(metas, response.totalItems);

    return metas;
  }

  // Handle custom TMDB Discover catalogs (tmdb.discover.{customId})
  if (id.startsWith('tmdb.discover.')) {
    logger.info(`Fetching TMDB discover catalog: ${id}, Type: ${type}, Page: ${page}`);

    const catalogConfig = config.catalogs?.find(c => c.id === id && c.type === type);
    const tmdbApiKey = config.apiKeys?.tmdb || process.env.TMDB_API_KEY || process.env.TMDB_API || process.env.BUILT_IN_TMDB_API_KEY || '';
    const isMovieCatalog = type === 'movie';
    const isSeriesCatalog = type === 'series';

    if (!tmdbApiKey) {
      logger.warn('[TMDB Discover] Missing API key');
      return [];
    }

    if (!isMovieCatalog && !isSeriesCatalog) {
      logger.warn(`[TMDB Discover] Unsupported type for discover catalog: ${type}`);
      return [];
    }

    const mediaType = isMovieCatalog ? 'movie' : 'tv';
    const discoverMetadata = catalogConfig?.metadata?.discover || {};
    const storedParams = discoverMetadata?.params || catalogConfig?.metadata?.discoverParams || {};
    const rawParams = storedParams && typeof storedParams === 'object' && !Array.isArray(storedParams)
      ? { ...storedParams }
      : {};
    if (genre && genre.toLowerCase() !== 'none') {
      const genreList = await getGenreList('tmdb', language, type === 'movie' ? 'movie' : 'series', config);
      const genreId = genreList.find((g: any) => g.name.toLowerCase() === genre.toLowerCase())?.id;
      if (genreId) {
        const existing = rawParams.with_genres ? String(rawParams.with_genres) : '';
        const existingIds = existing ? existing.split(',').map(s => s.trim()) : [];
        if (!existingIds.includes(String(genreId))) {
          existingIds.push(String(genreId));
        }
        rawParams.with_genres = existingIds.join(',');
      }
    }
    const discoverPage = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
    // TMDB discover serves no page past its 500th.
    if (discoverPage > 500) return endOfList();
    const resolvedParams = resolveDynamicTmdbDiscoverParams(rawParams, { timezone: config.timezone });
    const parameters = sanitizeTmdbDiscoverParams(
      resolvedParams,
      language,
      discoverPage,
      config.includeAdult || false,
      type as 'movie' | 'series'
    );

    // TMDB's discover/tv runtime filter matches only on episode_run_time, which is
    // empty for many shows, so it silently drops them. Filter locally instead,
    // falling back to last/next episode runtime (same chain getMeta uses for display).
    let runtimeGte: number | null = null;
    let runtimeLte: number | null = null;
    if (mediaType === 'tv') {
      const gte = Number(parameters['with_runtime.gte']);
      const lte = Number(parameters['with_runtime.lte']);
      if (parameters['with_runtime.gte'] !== undefined) {
        delete parameters['with_runtime.gte'];
        if (Number.isFinite(gte)) runtimeGte = gte;
      }
      if (parameters['with_runtime.lte'] !== undefined) {
        delete parameters['with_runtime.lte'];
        if (Number.isFinite(lte)) runtimeLte = lte;
      }
    }

    try {
      let results: any[];
      // Left unset under a runtime filter, which narrows the list locally.
      let reportedTotal: unknown;
      if (runtimeGte === null && runtimeLte === null) {
        const response = mediaType === 'movie'
          ? await moviedb.discoverMovie(parameters, config)
          : await moviedb.discoverTv(parameters, config);

        if (!response?.results || !Array.isArray(response.results) || response.results.length === 0) {
          logger.info(`[TMDB Discover] No results for ${id} at page ${discoverPage}`);
          return Array.isArray(response?.results) && discoverPage > (response.total_pages ?? 0) ? endOfList() : [];
        }
        results = response.results;
        reportedTotal = (response as any).total_results;
      } else {
        const filtered = await runtimeFilteredDiscoverPage({
          parameters, page: discoverPage, runtimeGte, runtimeLte, language, config,
          ttl: catalogConfig?.cacheTTL || CATALOG_TTL(),
        });
        if (filtered.items.length === 0) {
          logger.info(`[TMDB Discover] No results within the runtime range for ${id} at page ${discoverPage}`);
          return filtered.ended ? endOfList() : [];
        }
        results = filtered.items;
      }

      const metaType = mediaType === 'movie' ? 'movie' : 'series';
      const metas = await mapWithLimit(results, async (item: any) => {
        const stremioId = `tmdb:${item.id}`;

        try {
          const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
            return await getMeta(metaType, language, stremioId, config, userUUID, includeVideos);
          }, undefined, { enableErrorCaching: true, maxRetries: 2, config }, metaType as any, includeVideos);

          if (result && result.meta) {
            return result.meta;
          }
        } catch (error: any) {
          logger.warn(`[TMDB Discover] Failed to get meta for ${stremioId}: ${error.message}`);
        }

        return null;
      });

      const validMetas = metas.filter(meta => meta !== null);
      logger.success(`[TMDB Discover] Processed ${validMetas.length} items for ${id}`);
      return withTmdbListedTotal(validMetas, reportedTotal);
    } catch (error: any) {
      logger.error(`[TMDB Discover] Error fetching catalog ${id}: ${error.message}`);
      return [];
    }
  }

  // Handle TMDB Collection catalogs (tmdb.collection.{collectionId})
  if (id.startsWith('tmdb.collection.')) {
    logger.info(`Fetching TMDB collection catalog: ${id}, Page: ${page}`);

    const collectionId = id.split('.')[2];
    if (!collectionId) {
      logger.error(`[TMDB Collection] Invalid collection id format: ${id}`);
      return [];
    }

    const catalogConfig = config.catalogs?.find(c => c.id === id && c.type === type)
      || config.catalogs?.find(c => c.id === id);
    const collectionMeta = catalogConfig?.metadata || {};

    try {
      const collection = await moviedb.collectionInfo({ id: collectionId, language }, config);
      let parts = Array.isArray(collection?.parts) ? [...collection.parts] : [];
      if (!parts.length) {
        logger.info(`[TMDB Collection] Collection ${collectionId} has no parts`);
        return [];
      }

      if (config.sfw || !config.includeAdult) {
        parts = parts.filter((part: any) => !part?.adult);
      }
      if (collectionMeta.hideUnreleased) {
        const today = new Date().toISOString().slice(0, 10);
        parts = parts.filter((part: any) => part?.release_date && part.release_date <= today);
      }

      if (genre && genre.toLowerCase() !== 'none') {
        const genreList = await getGenreList('tmdb', language, 'movie', config);
        const genreObj = genreList.find(g => g.name === genre);
        if (genreObj) {
          parts = parts.filter((part: any) => Array.isArray(part?.genre_ids) && part.genre_ids.includes(genreObj.id));
        } else {
          logger.warn(`[TMDB Collection] Genre "${genre}" not found`);
        }
        if (!parts.length) return [];
      }

      // TMDB returns parts in no particular order: the Bond collection starts at 1973.
      const undatedLast = collectionMeta.sortDirection === 'desc' ? '' : '9999-99-99';
      parts.sort((a: any, b: any) => {
        const left = a?.release_date || undatedLast;
        const right = b?.release_date || undatedLast;
        return collectionMeta.sortDirection === 'desc' ? right.localeCompare(left) : left.localeCompare(right);
      });

      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
      const pageNum = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
      const pageParts = parts.slice((pageNum - 1) * pageSize, (pageNum - 1) * pageSize + pageSize);
      if (!pageParts.length) return [];

      const metas = await mapWithLimit(pageParts, async (part: any) => {
        const stremioId = `tmdb:${part.id}`;
        try {
          const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
            return await getMeta('movie', language, stremioId, config, userUUID, includeVideos);
          }, undefined, { enableErrorCaching: true, maxRetries: 2, config }, 'movie' as any, includeVideos);
          return result?.meta || null;
        } catch (error: any) {
          logger.warn(`[TMDB Collection] Failed to get meta for ${stremioId}: ${error.message}`);
          return null;
        }
      });

      const validMetas = metas.filter((meta: any) => meta !== null);
      logger.success(`[TMDB Collection] Processed ${validMetas.length} items for ${id} (page ${pageNum})`);
      return validMetas;
    } catch (error: any) {
      logger.error(`[TMDB Collection] Error fetching collection ${collectionId}: ${error.message}`);
      return [];
    }
  }

  // Handle TMDB List catalogs (tmdb.list.{listId} or tmdb.list.{listId}.movies/series)
  if (id.startsWith('tmdb.list.')) {
    logger.info(`Fetching TMDB list catalog: ${id}, Type: ${type}, Page: ${page}, Genre: ${genre}`);
    
    const catalogConfig = config.catalogs?.find(c => c.id === id);
    const tmdbApiKey = config.apiKeys?.tmdb || process.env.TMDB_API_KEY || process.env.TMDB_API || process.env.BUILT_IN_TMDB_API_KEY || '';
    
    if (!tmdbApiKey) {
      logger.warn('[TMDB List] Missing API key');
      return [];
    }
    
    // Formats: tmdb.list.{listId} or tmdb.list.{listId}.movies or tmdb.list.{listId}.series
    const parts = id.split('.');
    const listId = parts[2]; // The list ID is always at index 2
    const isUnified = parts.length === 3; // tmdb.list.{listId} = unified
    const isSplit = parts.length === 4; // tmdb.list.{listId}.movies or tmdb.list.{listId}.series
    
    if (!listId) {
      logger.error(`[TMDB List] Invalid list ID format: ${id}`);
      return [];
    }
    
    try {
      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
      const pageNum = typeof page === 'number' ? page : parseInt(String(page), 10) || 1;
      
      logger.debug(`[TMDB List] Fetching list ${listId}, page ${pageNum}, pageSize ${pageSize}`);
      
      const result = await moviedb.getTmdbListItems({ list_id: listId, page: pageNum }, config);
      
      if (!result || !result.items || result.items.length === 0) {
        logger.info(`[TMDB List] No items found for list ${listId} at page ${pageNum}`);
        return [];
      }
      
      logger.info(`[TMDB List] Fetched ${result.items.length} items from list ${listId}`);
      
      let items = result.items;
      if (isSplit) {
        const mediaType = parts[3];
        const tmdbMediaType = mediaType === 'movies' ? 'movie' : 'tv';
        items = items.filter((item: any) => item.media_type === tmdbMediaType);
        logger.debug(`[TMDB List] Filtered to ${items.length} ${mediaType} items`);
      }
      
      if (genre && genre.toLowerCase() !== 'none') {
        let genreList: Array<{ id: number; name: string }> = [];
        if (type === 'all') {
          const [movieGenres, seriesGenres] = await Promise.all([
            getGenreList('tmdb', language, "movie", config),
            getGenreList('tmdb', language, "series", config)
          ]);
          const genreMap = new Map();
          [...movieGenres, ...seriesGenres].forEach(g => genreMap.set(g.id, g));
          genreList = Array.from(genreMap.values());
          logger.debug(`[TMDB List] Combined genre list for 'all' type: ${genreList.length} genres`);
        } else {
          genreList = await getGenreList('tmdb', language, type as "movie" | "series", config);
        }
        
        const genreObj = genreList.find(g => g.name === genre);

        logger.debug(`[TMDB List] Genre object: ${JSON.stringify(genreObj)}`);
        if (genreObj) {
          const beforeCount = items.length;
          items = items.filter((item: any) => {
            return item.genre_ids && Array.isArray(item.genre_ids) && item.genre_ids.includes(genreObj.id);
          });
          logger.debug(`[TMDB List] Genre filter (${genre}): ${beforeCount} -> ${items.length} items`);
        } else {
          logger.warn(`[TMDB List] Genre "${genre}" not found in genre list`);
        }
      }
      
      const metas = await Promise.all(items.map(async (item: any) => {
        const itemType = item.media_type === 'movie' ? 'movie' : 'series';

        if (isUnified && type === 'all') {
        } else if (isUnified && itemType !== type) {
          return null;
        }
        
        const stremioId = `tmdb:${item.id}`;
        
        try {
          const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
            return await getMeta(itemType, language, stremioId, config, userUUID, includeVideos);
          }, undefined, {enableErrorCaching: true, maxRetries: 2, config}, itemType as any, includeVideos);
          
          if (result && result.meta) {
            return result.meta;
          }
        } catch (error: any) {
          logger.warn(`[TMDB List] Failed to get meta for ${stremioId}: ${error.message}`);
        }
        
        return null;
      }));
      
      let validMetas = metas.filter(meta => meta !== null);

      logger.success(`[TMDB List] Processed ${validMetas.length} items for list ${listId}`);
      // The list's count covers every entry, so it only fits a page nothing was
      // narrowed out of. A list that reports no count comes through as 0.
      const narrowed = !isUnified || type !== 'all' || (!!genre && genre.toLowerCase() !== 'none');
      if (!narrowed && result.total_results > 0) withListedTotal(validMetas, result.total_results);
      return validMetas;
      
    } catch (error: any) {
      logger.error(`[TMDB List] Error fetching list ${listId}: ${error.message}`);
      return [];
    }
  }

  // TMDB discover serves no page past its 500th.
  if (page > 500) return endOfList();
  const genreList = await getGenreList('tmdb', language, type as "movie" | "series", config);
  const parameters = await buildParameters(type, language, page, id, genre, genreList, config);

  // Log the full URL for airing_today catalog
  if (id === 'tmdb.airing_today') {
    const baseUrl = 'https://api.themoviedb.org/3';
    const endpoint = type === 'movie' ? '/discover/movie' : '/discover/tv';
    const queryParams = new URLSearchParams();
    Object.keys(parameters).forEach(key => {
      const value = parameters[key];
      if (value !== undefined && value !== null) {
        queryParams.append(key, String(value));
      }
    });
    queryParams.append('api_key', config.apiKeys?.tmdb || process.env.TMDB_API_KEY || process.env.TMDB_API || process.env.BUILT_IN_TMDB_API_KEY || '');
    const fullUrl = `${baseUrl}${endpoint}?${queryParams.toString()}`;
    // Note: Full URL/params logging removed to avoid exposing API keys in logs
  }

  const fetchFunction = type === "movie" 
    ? () => moviedb.discoverMovie(parameters, config) 
    : () => moviedb.discoverTv(parameters, config);

  const res: any = await fetchFunction();
  // define preferred provider as string
  
  // Sort results by release date (newest first) for catalogs that explicitly sort by release date
  // Top rated, year, and language catalogs should keep TMDB's default sorting, so skip this
  if (res?.results) {
    // Filter out spam entries for airing_today catalog
    if (id === 'tmdb.airing_today') {
      res.results = res.results.filter((item: any) => {
        const isSpam = !item.poster_path && !item.backdrop_path && item.vote_count === 0 && (!item.genre_ids || item.genre_ids.length === 0);
        return !isSpam;
      });
    }

    if (id === 'tmdb.top') {
      res.results.sort((a: any, b: any) => new Date(b.release_date).getTime() - new Date(a.release_date).getTime());
    }
    const metas = await Promise.all(res.results.map(async (item: any) => {
    let stremioId = `tmdb:${item.id}`;
    
    const result = await cacheWrapMetaSmart(userUUID, stremioId, async () => {
      return await getMeta(type, language, stremioId, config, userUUID, includeVideos);
    }, undefined, {enableErrorCaching: true, maxRetries: 2, config}, type as any, includeVideos);
    if (result && result.meta) {
      return result.meta;
    }
    return null;
  }));

  let validMetas = metas.filter(meta => meta !== null);

  return withTmdbListedTotal(validMetas, res.total_results);
  } else {
    return [];
  }
}

const TMDB_DISCOVER_PAGE_SIZE = 20;
// TMDB serves at most 500 pages of 20, whatever total it reports.
const TMDB_MAX_LISTED = 500 * TMDB_DISCOVER_PAGE_SIZE;

function withTmdbListedTotal(metas: any[], totalResults: unknown): any[] {
  if (typeof totalResults !== 'number') return metas;
  return withListedTotal(metas, Math.min(totalResults, TMDB_MAX_LISTED));
}

async function runtimeFilteredDiscoverPage(opts: {
  parameters: Record<string, any>;
  page: number;
  runtimeGte: number | null;
  runtimeLte: number | null;
  language: string;
  config: UserConfig;
  ttl: number;
}): Promise<{ items: any[]; ended: boolean }> {
  const { parameters, page, runtimeGte, runtimeLte, language, config, ttl } = opts;
  const { page: _page, ...shape } = parameters;
  const signature = createHash('md5').update(JSON.stringify([shape, runtimeGte, runtimeLte])).digest('hex').slice(0, 16);
  const wanted = page * TMDB_DISCOVER_PAGE_SIZE;
  const lastScanned = page + envInt('TMDB_RUNTIME_FILTER_EXTRA_PAGES', 20, 0);

  const kept: number[] = [];
  let ended = false;
  // TMDB discover serves no page past its 500th, so the scan ends there however many pages TMDB says it has.
  for (let tmdbPage = 1; kept.length < wanted && tmdbPage <= Math.min(lastScanned, 500); tmdbPage++) {
    const chunk = await cacheWrapGlobal(`tmdb-discover-runtime:v1:${signature}:${tmdbPage}`, async () => {
      const response = await moviedb.discoverTv({ ...parameters, page: tmdbPage }, config);
      if (!response || !Array.isArray(response.results)) throw new Error(`TMDB discover page ${tmdbPage} came back without results`);
      const checked = await mapWithLimit(response.results, async (item: any) => {
        try {
          const details = await moviedb.tvInfo({ id: item.id, language }, config);
          const runtime: number | null = await resolveSeriesRuntime(details);
          if (runtime === null) return item.id;
          if (runtimeGte !== null && runtime < runtimeGte) return null;
          if (runtimeLte !== null && runtime > runtimeLte) return null;
          return item.id;
        } catch {
          return item.id;
        }
      });
      return { ids: checked.filter((tmdbId: any) => tmdbId !== null), totalPages: Number(response.total_pages) || 0 };
    }, ttl, { resultClassifier: classifyResultAllowEmpty });
    kept.push(...(chunk?.ids || []));
    if (tmdbPage >= Math.min(chunk?.totalPages || 0, 500)) {
      ended = true;
      break;
    }
  }

  const items = kept.slice((page - 1) * TMDB_DISCOVER_PAGE_SIZE, wanted).map((tmdbId) => ({ id: tmdbId }));
  return { items, ended: ended && items.length === 0 };
}

async function buildParameters(type: string, language: string, page: number, id: string, genre: string, genreList: any[], config: UserConfig): Promise<any> {
  const parameters: any = { language, page, 'vote_count.gte': 50};

  /*if (id === 'tmdb.top' && type === 'series') {
    logger.debug('Applying genre exclusion for popular series catalog.');

    const excludedGenreIds = [
      '10767', // Talk
      '10763', // News
      '10768', // War & Politics
    ];
    
    parameters.without_genres = excludedGenreIds.join(',');
    
    logger.debug(`Excluding genre IDs: ${parameters.without_genres}`);
  }*/
  parameters.include_adult = config.includeAdult;

  const certificationFilter = tmdbCertificationFilter(config.ageRating, type === "movie" ? "movie" : "tv");
  if (certificationFilter) Object.assign(parameters, certificationFilter);

  if (id.includes("streaming")) {
    const provider = findProvider(id.split(".")[1]);
    logger.debug(`Found provider: ${JSON.stringify(provider)}`);

    if(genre && genre.toLowerCase() !== 'none') {
      parameters.with_genres = findGenreId(genre, genreList);
    }
    parameters.with_watch_providers = provider.watchProviderId
    parameters.watch_region = provider.country;
    parameters.with_watch_monetization_types = "flatrate|free|ads";
    delete parameters['vote_count.gte'];
    const catalogConfig = config._currentCatalogConfig;
    if (catalogConfig?.sort) {
      const direction = catalogConfig.sortDirection || 'desc';
      let sortField = catalogConfig.sort;
      
      if (sortField === 'release_date') {
        sortField = type === 'movie' ? 'primary_release_date' : 'first_air_date';
      }
      
      parameters.sort_by = `${sortField}.${direction}`;
      
      if (sortField === 'vote_average') {
        parameters['vote_count.gte'] = 50; 
      }
    } else {
       parameters.sort_by = 'popularity.desc';
    }
  } else {
    const catalogConfig = config._currentCatalogConfig;
    if (catalogConfig?.sort && (id === 'tmdb.year' || id === 'tmdb.language')) {
      const direction = catalogConfig.sortDirection || 'desc';
      let sortField = catalogConfig.sort;
      
      if (sortField === 'release_date') {
        sortField = type === 'movie' ? 'primary_release_date' : 'first_air_date';
      }
      
      parameters.sort_by = `${sortField}.${direction}`;
      
      if (sortField === 'vote_average') {
        parameters['vote_count.gte'] = 50; 
      }
    }
    
    switch (id) {
      case "tmdb.top":
        parameters.sort_by = 'primary_release_date.desc'
        if(genre && genre.toLowerCase() !== 'none') {
          logger.debug(`Found genre: ${genre}, genre ID: ${findGenreId(genre, genreList)}`);
          parameters.with_genres = findGenreId(genre, genreList);
        }
        if (type === "series") {
          parameters.watch_region = language.split("-")[1];
          parameters.with_watch_monetization_types = "flatrate|free|ads|rent|buy";
        }
        break;
      case "tmdb.year":
        const year = genre && genre.toLowerCase() !== 'none' ? genre : new Date().getFullYear();
        parameters[type === "movie" ? "primary_release_year" : "first_air_date_year"] = year;
        if (catalogConfig?.minVotes !== undefined && catalogConfig.minVotes !== null) {
          parameters['vote_count.gte'] = catalogConfig.minVotes;
        }
        // Only set default sort if no custom sort is configured
        if (!catalogConfig?.sort) {
          parameters.sort_by = 'popularity.desc';
        }
        break;
      case "tmdb.language":
        const findGenre = genre && genre.toLowerCase() !== 'none' ? findLanguageCode(genre, await getLanguages(config)) : language.split("-")[0];
        parameters.with_original_language = findGenre;
        // Only set default sort if no custom sort is configured
        if (!catalogConfig?.sort) {
          parameters.sort_by = 'popularity.desc';
        }
        break;
      case "tmdb.top_rated":
        // Sort by vote average (highest rated first) with minimum vote count
        parameters.sort_by = type === "movie" ? 'vote_average.desc' : 'vote_average.desc';
        parameters['vote_count.gte'] = 500; // Require at least 500 votes for top rated
        // Exclude Documentary (99) and News (10755) genres
        parameters.without_genres = '99,10755';
        if(genre && genre.toLowerCase() !== 'none') {
          logger.debug(`Found genre: ${genre}, genre ID: ${findGenreId(genre, genreList)}`);
          parameters.with_genres = findGenreId(genre, genreList);
        }
        break;
      case "tmdb.airing_today":
        // Filter for TV shows with episodes airing today
        // Use first_air_date to find shows that first aired, but for "airing today" we want shows with episodes today
        // TMDB's discover endpoint doesn't have direct "airing today" filter, so we use air_date range
        // Use user's configured timezone (or server timezone as fallback)
        const userTimezone = config.timezone || process.env.TZ || 'UTC';
        const formatter = new Intl.DateTimeFormat('en-CA', { 
          timeZone: userTimezone, 
          year: 'numeric', 
          month: '2-digit', 
          day: '2-digit' 
        });
        const today = formatter.format(new Date()); // YYYY-MM-DD format in user's timezone
        parameters['air_date.gte'] = today;
        parameters['air_date.lte'] = today;
        parameters.sort_by = 'popularity.desc';
        parameters.with_type = '2|3|4'; // Filter by TV show types (Scripted, Reality, Miniseries)
        delete parameters['vote_count.gte'];
        if(genre && genre.toLowerCase() !== 'none') {
          parameters.with_origin_country = genre.toUpperCase();
          logger.debug(`Found origin country: ${genre}`);
        }
        break;
      default:
        break;
    }
  }
  return parameters;
}

function findGenreId(genreName: string, genreList: any[]): number | undefined {
  const genreData = genreList.find(genre => genre.name === genreName);
  return genreData ? genreData.id : undefined;
}

function findLanguageCode(genre: string, languages: any[]): string {
  const language = languages.find((lang) => lang.name === genre);
  return language ? language.iso_639_1.split("-")[0] : "";
}

async function sanitizeTvdbDiscoverParams(
  rawParams: any,
  language: string,
  catalogType: 'movie' | 'series',
  config: UserConfig
): Promise<Record<string, any>> {
  const sanitized: Record<string, any> = {};
  const isPlainObject = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams);

  if (isPlainObject) {
    for (const [key, rawValue] of Object.entries(rawParams)) {
      if (!/^[a-zA-Z0-9._]+$/.test(key)) continue;
      if (rawValue === null || rawValue === undefined) continue;

      if (typeof rawValue === 'string') {
        const value = rawValue.trim();
        if (!value) continue;
        sanitized[key] = value;
        continue;
      }

      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        sanitized[key] = rawValue;
      }
    }
  }

  const langParts = language.split('-');
  const countryCode2 = langParts[1] || 'US';
  const defaultLang = 'eng';
  const defaultCountry = to3LetterCountryCode(countryCode2).toLowerCase();

  const allowedSorts = catalogType === 'movie'
    ? new Set(['score', 'firstAired', 'name'])
    : new Set(['score', 'firstAired', 'lastAired', 'name']);

  const numericFields = new Set(['company', 'contentRating', 'genre', 'status', 'year']);
  for (const field of numericFields) {
    if (sanitized[field] === undefined) continue;
    const numericValue = Number(sanitized[field]);
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      delete sanitized[field];
      continue;
    }
    sanitized[field] = Math.floor(numericValue);
  }

  sanitized.lang = typeof sanitized.lang === 'string' && sanitized.lang.trim()
    ? sanitized.lang.trim().toLowerCase()
    : defaultLang;

  sanitized.country = typeof sanitized.country === 'string' && sanitized.country.trim()
    ? sanitized.country.trim().toLowerCase()
    : defaultCountry;

  if (!allowedSorts.has(String(sanitized.sort || '').trim())) {
    sanitized.sort = 'score';
  }

  if (catalogType === 'series') {
    const sortType = String(sanitized.sortType || 'desc').toLowerCase();
    sanitized.sortType = sortType === 'asc' ? 'asc' : 'desc';
  } else {
    delete sanitized.sortType;
  }

  const allowedParams = new Set(['company', 'contentRating', 'country', 'genre', 'lang', 'sort', 'sortType', 'status', 'year']);
  for (const key of Object.keys(sanitized)) {
    if (!allowedParams.has(key)) {
      delete sanitized[key];
    }
  }

  return sanitized;
}

function sanitizeTmdbDiscoverParams(
  rawParams: any,
  language: string,
  page: number,
  includeAdultFallback: boolean,
  catalogType: 'movie' | 'series'
): Record<string, any> {
  const sanitized: Record<string, any> = {};
  const isPlainObject = rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams);

  if (isPlainObject) {
    for (const [key, rawValue] of Object.entries(rawParams)) {
      if (!/^[a-zA-Z0-9._]+$/.test(key)) continue;
      if (key === 'api_key') continue;

      if (rawValue === null || rawValue === undefined) continue;

      if (Array.isArray(rawValue)) {
        const arrayValues = rawValue
          .map(v => String(v).trim())
          .filter(Boolean);
        if (arrayValues.length > 0) {
          sanitized[key] = arrayValues.join(',');
        }
        continue;
      }

      if (typeof rawValue === 'string') {
        const value = rawValue.trim();
        if (!value) continue;
        if (value.toLowerCase() === 'true') {
          sanitized[key] = true;
        } else if (value.toLowerCase() === 'false') {
          sanitized[key] = false;
        } else {
          sanitized[key] = value;
        }
        continue;
      }

      if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
        sanitized[key] = rawValue;
        continue;
      }

      if (typeof rawValue === 'boolean') {
        sanitized[key] = rawValue;
      }
    }
  }

  sanitized.page = Math.max(1, Number(page) || 1);
  sanitized.language = sanitized.language || language;

  if (typeof sanitized.include_adult !== 'boolean') {
    sanitized.include_adult = !!includeAdultFallback;
  }

  if (!sanitized.sort_by) {
    sanitized.sort_by = 'popularity.desc';
  }

  const commonAllowedParams = new Set([
    'page',
    'language',
    'include_adult',
    'sort_by',
    'vote_average.gte',
    'vote_average.lte',
    'vote_count.gte',
    'vote_count.lte',
    'watch_region',
    'with_watch_monetization_types',
    'with_watch_providers',
    'without_watch_providers',
    'with_genres',
    'without_genres',
    'with_companies',
    'without_companies',
    'with_keywords',
    'without_keywords',
    'with_origin_country',
    'with_original_language',
    'with_runtime.gte',
    'with_runtime.lte'
  ]);

  const movieOnlyAllowedParams = new Set([
    'certification',
    'certification.gte',
    'certification.lte',
    'certification_country',
    'include_video',
    'primary_release_year',
    'primary_release_date.gte',
    'primary_release_date.lte',
    'release_date.gte',
    'release_date.lte',
    'region',
    'with_cast',
    'with_crew',
    'with_people',
    'with_release_type',
    'year'
  ]);

  const tvOnlyAllowedParams = new Set([
    'air_date.gte',
    'air_date.lte',
    'first_air_date_year',
    'first_air_date.gte',
    'first_air_date.lte',
    'include_null_first_air_dates',
    'screened_theatrically',
    'timezone',
    'with_networks',
    'with_status',
    'with_type'
  ]);

  const allowedParams = catalogType === 'movie'
    ? new Set([...commonAllowedParams, ...movieOnlyAllowedParams])
    : new Set([...commonAllowedParams, ...tvOnlyAllowedParams]);

  for (const key of Object.keys(sanitized)) {
    if (!allowedParams.has(key)) {
      delete sanitized[key];
    }
  }

  // Certification filters should be sent as a pair
  const hasCertValue = !!sanitized.certification || !!sanitized['certification.gte'] || !!sanitized['certification.lte'];
  if (!!sanitized.certification && !sanitized.certification_country) {
    delete sanitized.certification;
  }
  if (!!sanitized['certification.gte'] && !sanitized.certification_country) {
    delete sanitized['certification.gte'];
  }
  if (!!sanitized['certification.lte'] && !sanitized.certification_country) {
    delete sanitized['certification.lte'];
  }
  if (!!sanitized.certification_country && !hasCertValue) {
    delete sanitized.certification_country;
  }

  // Watch provider filter requires region
  if (!!sanitized.with_watch_providers && !sanitized.watch_region) {
    delete sanitized.with_watch_providers;
    delete sanitized.with_watch_monetization_types;
  } else if (!!sanitized.with_watch_providers && !sanitized.with_watch_monetization_types) {
    sanitized.with_watch_monetization_types = 'flatrate|free|ads|rent|buy';
  }

  if (catalogType === 'movie') {
    delete sanitized['air_date.gte'];
    delete sanitized['air_date.lte'];
    delete sanitized['first_air_date.gte'];
    delete sanitized['first_air_date.lte'];
    delete sanitized.first_air_date_year;
    delete sanitized.with_type;

    if (sanitized.with_release_type) {
      // Only release_date follows with_release_type; primary_release_date ignores it.
      if (typeof sanitized.sort_by === 'string' && sanitized.sort_by.startsWith('primary_release_date.')) {
        sanitized.sort_by = sanitized.sort_by.replace('primary_release_date.', 'release_date.');
      }
      // With no region the type matches a release in any country.
      if (!sanitized.region) {
        const country = String(language || '').split('-')[1];
        if (country) sanitized.region = country.toUpperCase();
      }
    }
  } else {
    delete sanitized['primary_release_date.gte'];
    delete sanitized['primary_release_date.lte'];
    delete sanitized.primary_release_year;
    delete sanitized.region;
  }

  return sanitized;
}

function findProvider(providerId: string): any {
  const provider = (CATALOG_TYPES as any).streaming[providerId];
  if (!provider) throw new Error(`Could not find provider: ${providerId}`);
  return provider;
}

const EXTERNAL_SEEN_ID_MEMORY = 500;

async function getExternalAddonCatalog(type: string, catalogId: string, genre: string, page: number, language: string, config: UserConfig, userUUID: string, includeVideos: boolean = false, skip?: number): Promise<any[]> {
  try {
    const userCatalog = config.catalogs?.find(c => c.id === catalogId && c.type === type);
    if (!userCatalog || (!userCatalog.sourceUrl && !userCatalog.source)) {
      logger.error(`[External Addon] No source URL found for catalog: ${catalogId}`);
      return [];
    }

    const catalogUrl = userCatalog.sourceUrl || userCatalog.source;
    const catalogTTL = userCatalog.cacheTTL ?? parseInt(process.env.CATALOG_TTL || String(24 * 60 * 60), 10);
    const batchSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
    const useCursor = skip !== undefined && redis;
    const stremioSkip = skip ?? (page - 1) * batchSize;

    const owner = accountOwner(config);
    const filterPrint = require('../utils/catalogFilters.js').contentFilterPrint(config);
    const cursorKey = useCursor ? `catalog-cursor:${owner ? `${userUUID}@${owner}` : userUUID}:${catalogId}:${type}:${genre || 'all'}${filterPrint ? `:f=${filterPrint}` : ''}` : null;
    let upstreamSkip: number;
    const seenIds = new Set<string>();

    if (!useCursor) {
      upstreamSkip = stremioSkip;
    } else if (stremioSkip === 0) {
      upstreamSkip = 0;
      await redis!.del(cursorKey!);
    } else {
      const raw = await redis!.get(cursorKey!);
      if (raw) {
        const cursor = JSON.parse(raw);
        if (cursor.served === stremioSkip) {
          upstreamSkip = cursor.upstreamOffset;
          for (const id of cursor.seenIds || []) seenIds.add(id);
        } else {
          logger.debug(`[External Addon] ${catalogId}: cursor mismatch (served=${cursor.served}, skip=${stremioSkip}) - falling back to skip offset`);
          upstreamSkip = stremioSkip;
          await redis!.del(cursorKey!);
        }
      } else {
        logger.debug(`[External Addon] ${catalogId}: no cursor for skip=${stremioSkip} - falling back to skip offset`);
        upstreamSkip = stremioSkip;
      }
    }

    logger.info(`[External Addon] ${catalogId}: type=${type}, stremioSkip=${stremioSkip}, upstreamSkip=${upstreamSkip}, genre=${genre || 'none'}`);

    // Filter here (not at the catalog route) so the pagination cursor below counts
    // post-filter items. The route detects this via filtersAlreadyApplied and skips re-filtering.
    const { applyCatalogFilters, catalogFiltersActive } = require('../utils/catalogFilters.js');
    const { fillMaxPages, cursorTtlSeconds } = require('./catalogPagination');

    const sourceKey = createHash('sha256').update(String(catalogUrl)).digest('hex').slice(0, 16);
    const readBatch = async (offset: number) => {
      const cacheKey = `custom-batch:${catalogId}:${sourceKey}:${genre || 'all'}:skip=${offset}:ttl:${catalogTTL}`;
      return await cacheWrap(cacheKey, async () => {
        return await fetchStremThruCatalog(catalogUrl, offset, genre);
      }, catalogTTL, { enableErrorCaching: true, maxRetries: 2 });
    };

    const collected: any[] = [];
    let offset = upstreamSkip;
    let batchesRead = 0;

    const filtersActive = catalogFiltersActive({ config, catalogConfig: userCatalog, cleanId: catalogId });
    const maxBatches = filtersActive ? fillMaxPages() : 1;

    while (collected.length < batchSize && batchesRead < maxBatches) {
      const items = await readBatch(offset);
      batchesRead += 1;
      if (!items?.length) {
        logger.debug(`[External Addon] No items returned for ${catalogId} at skip=${offset}`);
        break;
      }

      for (let i = 0; i < items.length; i += batchSize) {
        const chunk = items.slice(i, i + batchSize);
        const upstreamArtMode = upstreamArtModeOf(userCatalog.metadata);
        const parse = () => parseStremThruItems(chunk, type, genre, language, config, includeVideos, { upstreamArtMode });
        let metas = includeVideos ? await parse() : await readCatalogItemsPage(config, chunk, `${language}:${upstreamArtMode}`, parse);
        metas = await applyCatalogFilters(metas, { type, config, catalogConfig: userCatalog, cleanId: catalogId });
        for (const meta of metas) {
          const id = meta?.id;
          if (id && seenIds.has(id)) continue;
          if (id) seenIds.add(id);
          collected.push(meta);
        }
      }
      offset += items.length;
    }

    if (cursorKey && offset > upstreamSkip) {
      const newServed = stremioSkip + collected.length;
      const recentIds = [...seenIds].slice(-EXTERNAL_SEEN_ID_MEMORY);
      await redis!.set(
        cursorKey,
        JSON.stringify({ served: newServed, upstreamOffset: offset, seenIds: recentIds }),
        'EX',
        catalogTTL > 0 ? catalogTTL : cursorTtlSeconds()
      );
    }

    logger.success(`[External Addon] ${catalogId}: ${collected.length} items from ${batchesRead} batch(es) (stremioSkip=${stremioSkip}, nextUpstream=${offset})`);
    return collected;

  } catch (err: any) {
    logger.error(`[External Addon] Error processing catalog ${catalogId}: ${err.message}`);
    return [];
  }
}

async function getTraktCatalog(
  type: string, 
  catalogId: string, 
  genre: string, 
  page: number, 
  language: string, 
  config: UserConfig, 
  userUUID: string, 
  includeVideos: boolean = false
): Promise<any[]> {
  let _forceTokenRefresh = false;
  let accessToken: string | null | undefined = undefined;

  const ensureTraktAccessToken = async (): Promise<string | null> => {
    if (!_forceTokenRefresh && accessToken !== undefined) {
      return accessToken;
    }

    accessToken = await getTraktAccessToken(config, _forceTokenRefresh);
    if (!accessToken) {
      logger.warn(`Trakt not connected for user ${userUUID} (catalog: ${catalogId})`);
    }
    _forceTokenRefresh = false;
    return accessToken;
  };

  for (let attempt = 0; attempt < 2; attempt++) {
  try {
    logger.info(`Fetching Trakt catalog: ${catalogId}, Genre: ${genre}, Page: ${page}`);

    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;

    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    const sort = catalogConfig?.sort === 'default' ? undefined : catalogConfig?.sort;
    const sortDirection = catalogConfig?.sortDirection;
    // Determine content type filter for API
    let traktType: 'movies' | 'shows' | undefined;
    if (type === 'movie') traktType = 'movies';
    else if (type === 'series') traktType = 'shows';
    // If type is 'all', traktType remains undefined

    let genreSlug = undefined;
    if (genre && genre !== 'None') {
       // Fetch the full genre objects list (cached)
       const genreList = await require('../utils/traktUtils.js').fetchTraktGenres(traktType || 'all');
       
       // Find the object where name matches the user selection
       const genreObj = genreList.find((g: any) => g.name === genre);
       
       // Use the slug if found, otherwise fallback to lowercase (handles legacy/manual inputs)
       genreSlug = genreObj ? genreObj.slug : genre.toLowerCase();
       
       logger.debug(`[Trakt] Resolved genre '${genre}' to slug '${genreSlug}'`);
    }
    
    let response: any;
    
    if (catalogId === 'trakt.upnext') {
      // Trakt Up Next catalog with last_activities optimization
      // Up Next only has one page - return empty for page 2+
      if (page > 1) {
        logger.info(`Up Next: Page ${page} requested, returning empty (only page 1 exists)`);
        response = { 
          items: [], 
          hasMore: false
        };
      } else {
        const token = await ensureTraktAccessToken();
        if (!token) {
          return [];
        }

        const upNextStart = Date.now();
        logger.info('Up Next: Starting catalog fetch');
        
        const cacheKey = `trakt_upnext_${token.substring(0, 8)}`;
        const timestampKey = `trakt_upnext_timestamp_${token.substring(0, 8)}`;
        const cacheTTL = 300; // 5 minutes for items
        const timestampTTL = 3600; // 1 hour for timestamp (persists across cache refreshes)
        
        const cacheCheckStart = Date.now();
        const cachedData = await cacheWrap(cacheKey, async () => null, cacheTTL);

        // Get last known timestamp (longer TTL so it persists)
        // Only use the saved timestamp to short-circuit rebuild when we still have cached items.
        // If the items cache has expired (cachedData is null), force a rebuild by not passing the timestamp.
        const cachedTimestamp = cachedData ? await cacheWrap(timestampKey, async () => null, timestampTTL) : null;
        const cacheCheckTime = Date.now() - cacheCheckStart;
        logger.info(`Up Next: Cache check took ${cacheCheckTime}ms`);
        
        const fetchStart = Date.now();
        const result = await fetchTraktUpNextEpisodes(token, cachedTimestamp);
        const fetchTime = Date.now() - fetchStart;
        logger.info(`Up Next: fetchTraktUpNextEpisodes took ${fetchTime}ms`);
        
        let allItems: any[];
        
        if (result.items.length === 0 && cachedData?.items) {
          logger.info(`Up Next: No activity changes, extending cache for ${cachedData.items.length} items`);
          allItems = cachedData.items;
          
          await cacheWrap(cacheKey, async () => cachedData, cacheTTL);
        } else {
          allItems = result.items;
          
          const parseStart = Date.now();
          // Cache both items and timestamp
          await cacheWrap(cacheKey, async () => ({ items: allItems, watched_at: result.watched_at }), cacheTTL);
          await cacheWrap(timestampKey, async () => result.watched_at, timestampTTL);
          const parseTime = Date.now() - parseStart;
          
          logger.info(`Up Next: Rebuilt and cached ${allItems.length} items (watched_at: ${result.watched_at}) [cache write: ${parseTime}ms]`);
        }
        
        const totalTime = Date.now() - upNextStart;
        logger.info(`Up Next: Total catalog fetch time: ${totalTime}ms`);

        const airedAt = (item: any) => {
          const at = item?.upNextEpisode?.first_aired ? new Date(item.upNextEpisode.first_aired).getTime() : NaN;
          return Number.isFinite(at) ? at : 0;
        };
        const ordered = catalogConfig?.metadata?.upNextSort === 'aired'
          ? allItems.map((item, index) => ({ item, index })).sort((a, b) => (airedAt(b.item) - airedAt(a.item)) || (a.index - b.index)).map(({ item }) => item)
          : allItems;

        response = { 
          items: ordered.slice(0, 50),
          hasMore: false
        };
      }
    } else if (catalogId === 'trakt.unwatched') {
      // Trakt Unwatched Episodes catalog (all unwatched episodes grouped per show)
      if (page > 1) {
        logger.info(`Unwatched: Page ${page} requested, returning empty (only page 1 exists)`);
        response = { items: [], hasMore: false };
      } else {
        const token = await ensureTraktAccessToken();
        if (!token) {
          return [];
        }

        const runStart = Date.now();
        logger.info('Unwatched: Starting catalog fetch');

        const cacheKey = `trakt_unwatched_${token.substring(0, 8)}`;
        const timestampKey = `trakt_unwatched_timestamp_${token.substring(0, 8)}`;
        const cacheTTL = 300; // 5 minutes
        const timestampTTL = 3600; // 1 hour

        const cachedData = await cacheWrap(cacheKey, async () => null, cacheTTL);
        const cachedTimestamp = await cacheWrap(timestampKey, async () => null, timestampTTL);

        const result = await fetchTraktUnwatchedEpisodes(token, cachedTimestamp);

        let allItems: any[];
        if (result.items.length === 0 && cachedData?.items) {
          logger.info(`Unwatched: No activity changes, extending cache for ${cachedData.items.length} items`);
          allItems = cachedData.items;
          await cacheWrap(cacheKey, async () => cachedData, cacheTTL);
        } else {
          allItems = result.items;
          await cacheWrap(cacheKey, async () => ({ items: allItems, watched_at: result.watched_at }), cacheTTL);
          await cacheWrap(timestampKey, async () => result.watched_at, timestampTTL);
          logger.info(`Unwatched: Rebuilt and cached ${allItems.length} items (watched_at: ${result.watched_at})`);
        }

        const total = Date.now() - runStart;
        logger.info(`Unwatched: Total catalog fetch time: ${total}ms`);

        response = { items: allItems, hasMore: false };
      }
    } else if (catalogId === 'trakt.calendar') {
      // Trakt Calendar - Shows airing soon
      // Only shows page 1, returns empty for page 2+
      if (page > 1) {
        logger.info(`Trakt Calendar: Page ${page} requested, returning empty (only page 1 exists)`);
        response = { items: [], hasMore: false };
      } else {
        const token = await ensureTraktAccessToken();
        if (!token) {
          return [];
        }

        // Get timezone from config or default to UTC
        const timezone = config.timezone || process.env.TZ || 'UTC';
        
        // Get today's date in the user's timezone (YYYY-MM-DD format)
        // Create a date formatter for the user's timezone
        const formatter = new Intl.DateTimeFormat('en-CA', { 
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit'
        });
        const startDate = formatter.format(new Date()); // Returns YYYY-MM-DD
        
        // Get configured days (1-7), default to 1 if not set
        const catalogConfig = config.catalogs?.find(c => c.id === 'trakt.calendar');
        const days = catalogConfig?.metadata?.airingSoonDays || 1;
        const clampedDays = Math.max(1, Math.min(7, days));
        
        logger.info(`Trakt Calendar: Fetching shows airing in next ${clampedDays} day(s) (${startDate}, timezone: ${timezone})`);
        
        // Fetch shows for the configured number of days
        const calendarResult = await fetchTraktCalendarShows(token, startDate, clampedDays, catalogConfig?.cacheTTL);
        
        response = {
          items: calendarResult.items,
          hasMore: false
        };
        
        logger.info(`Trakt Calendar: Retrieved ${response.items.length} shows`);
      }
    } else if (catalogId.startsWith('trakt.most_favorited.')) {
      // Format: trakt.most_favorited.{type}.{period}
      // Example: trakt.most_favorited.movies.weekly
      const parts = catalogId.split('.');
      if (parts.length !== 4) {
        logger.error(`Invalid Trakt most_favorited ID format: ${catalogId}`);
        return [];
      }
      const favType = parts[2]; // 'movies' or 'shows'
      const favPeriod = parts[3]; // 'daily', 'weekly', 'monthly', 'all'
      logger.debug(`Fetching Trakt most favorited: type=${favType}, period=${favPeriod}`);
      response = await fetchTraktMostFavoritedItems(favType as 'movies' | 'shows', favPeriod as any, page, pageSize, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.trending.movies') {
      logger.debug('Fetching Trakt trending movies');
      const result = await fetchTraktTrendingItems('movies', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.trending.shows') {
      logger.debug('Fetching Trakt trending shows');
      const result = await fetchTraktTrendingItems('shows', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.popular.movies') {
      logger.debug('Fetching Trakt popular movies');
      const result = await fetchTraktPopularItems('movies', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.popular.shows') {
      logger.debug('Fetching Trakt popular shows');
      const result = await fetchTraktPopularItems('shows', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.anticipated.movies') {
      logger.debug('Fetching Trakt anticipated movies');
      const result = await fetchTraktAnticipatedItems('movies', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.anticipated.shows') {
      logger.debug('Fetching Trakt anticipated shows');
      const result = await fetchTraktAnticipatedItems('shows', page, pageSize, genreSlug, catalogConfig?.cacheTTL);
      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems, totalPages: result.totalPages };
    } else if (catalogId === 'trakt.watchlist') {
      // Unified watchlist
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt unified watchlist`);
      response = await fetchTraktWatchlistItems(token, undefined, page, pageSize, sort, sortDirection, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.watchlist.movies') {
      // Movies-only watchlist
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt watchlist (movies only)`);
      response = await fetchTraktWatchlistItems(token, 'movies', page, pageSize, sort, sortDirection, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.watchlist.series') {
      // Series-only watchlist
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt watchlist (shows only)`);
      response = await fetchTraktWatchlistItems(token, 'shows', page, pageSize, sort, sortDirection, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.favorites.movies') {
      // Movies-only favorites
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt favorites (movies only)`);
      response = await fetchTraktFavoritesItems(token, 'movies', page, pageSize, sort, sortDirection, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.favorites.shows') {
      // Shows-only favorites
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt favorites (shows only)`);
      response = await fetchTraktFavoritesItems(token, 'shows', page, pageSize, sort, sortDirection, genreSlug, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.recommendations.movies') {
      // Movies-only recommendations
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt recommendations (movies only)`);
      response = await fetchTraktRecommendationsItems(token, 'movies', page, 50, catalogConfig?.cacheTTL);
    } else if (catalogId === 'trakt.recommendations.shows') {
      // Shows-only recommendations
      const token = await ensureTraktAccessToken();
      if (!token) {
        return [];
      }
      logger.debug(`Fetching Trakt recommendations (shows only)`);
      response = await fetchTraktRecommendationsItems(token, 'shows', page, 50, catalogConfig?.cacheTTL);
    } else {
      // Custom list: supports two formats:
      // - trakt.list.<traktListId>
      // - trakt.<username>.<listSlug>  (legacy/backwards-compatible)
      const parts = catalogId.split('.');
      if (parts.length < 3) {
        logger.error(`Invalid Trakt list ID format: ${catalogId}`);
        return [];
      }

      const privacy = catalogConfig?.metadata?.privacy || 'public';
      // Unauthenticated Trakt requests hit their CDN cache (s-maxage=3600)
      const listAccessToken = (privacy === 'public' && !config.apiKeys?.traktTokenId)
        ? ''
        : (await ensureTraktAccessToken() || '');

      if (privacy !== 'public' && !listAccessToken) {
        return [];
      }

      if (parts[1] === 'list') {
        // New numeric list-id format
        let listId = parts[2];
        // Remove .movies or .series suffix if present
        let splitType: string | undefined;
        if (listId.endsWith('.movies')) {
          listId = listId.slice(0, -7);
          splitType = 'movies';
        } else if (listId.endsWith('.series')) {
          listId = listId.slice(0, -7);
          splitType = 'shows';
        }

        logger.debug(`Fetching Trakt list by id: ${listId} (splitType=${splitType || 'all'}), privacy=${privacy})`);
        response = await fetchTraktListItemsById(listId, listAccessToken, traktType, page, pageSize, sort, genreSlug, sortDirection, catalogConfig?.cacheTTL, privacy);
      } else {
        // Legacy username + slug format
        const username = parts[1];
        let listSlug = parts.slice(2).join('.');
        // Remove .movies or .series suffix if present (from split catalogs)
        if (listSlug.endsWith('.movies')) {
          listSlug = listSlug.slice(0, -7); // Remove '.movies'
        } else if (listSlug.endsWith('.series')) {
          listSlug = listSlug.slice(0, -7); // Remove '.series'
        }

        logger.debug(`Fetching Trakt list: ${username}/${listSlug}, privacy=${privacy})`);
        response = await fetchTraktListItems(username, listSlug, listAccessToken, traktType, page, pageSize, sort, genreSlug, sortDirection, catalogConfig?.cacheTTL, privacy);
      }
    }
    
    // Log pagination info
    if (response.totalItems !== undefined && response.totalPages !== undefined) {
      logger.debug(
        `Trakt pagination - page ${page}/${response.totalPages}, ` +
        `items: ${response.items.length}, totalItems: ${response.totalItems}, hasMore: ${response.hasMore}`
      );
    } else {
      logger.debug(
        `Trakt pagination - page ${page}, items: ${response.items.length}, hasMore: ${response.hasMore}`
      );
    }
    
    // Early exit for empty pages
    if (!response.hasMore && response.items.length === 0) {
      logger.debug(`Trakt early exit - no more items at page ${page}`);
      return [];
    }
    
    const parseStart = Date.now();
    // Pass useShowPosterForUpNext setting to items
    const useShowPoster = catalogConfig?.metadata?.useShowPosterForUpNext || false;
    logger.debug(`Up Next: useShowPosterForUpNext = ${useShowPoster}`);
    let metas = await parseTraktItems(response.items, type, language, config, includeVideos, useShowPoster);
    if (catalogId.startsWith('trakt.watchlist')) {
      metas = stampListedAt(metas, response.items, (item: any) => (item?.movie ?? item?.show)?.ids ?? {}, (item: any) => item?.listed_at);
    }
    const parseTime = Date.now() - parseStart;
    logger.info(`Up Next: parseTraktItems took ${parseTime}ms for ${response.items.length} items`);
    
    logger.success(`[Trakt] Processed ${metas.length} items for catalog ${catalogId} (page ${page})`);
    return withListedTotal(metas, response.totalItems);
    
  } catch (err: any) {
    if (attempt === 0 && err.response?.status === 401 && config.apiKeys?.traktTokenId) {
      logger.warn(`[Trakt] 401 Unauthorized for catalog ${catalogId}, force-refreshing token and retrying`);
      _forceTokenRefresh = true;
      accessToken = undefined;
      continue;
    }
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[Trakt] Error processing catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    logger.error(`Full stack trace:`, err.stack);
    return [];
  }
  } // end retry loop
  return [];
}

/**
 * Get AniList catalog items for a user's list
 * Handles 'anilist.*' catalog IDs (e.g., anilist.Watching, anilist.Completed)
 */
async function getAniListCatalog(
  type: string,
  catalogId: string,
  genre: string | null,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    logger.info(`[AniList] Fetching catalog: ${catalogId}, Page: ${page}`);
    
    // Handle trending catalog - doesn't require username
    if (catalogId === 'anilist.trending') {
      const pageSize = 50;
      const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
      const customCacheTTL = catalogConfig?.cacheTTL ?? null;
      const sfw = config.sfw || false;
      const accessToken = await getAnilistAccessToken(config);

      // Fetch trending anime with caching
      // Include sfw in cache key to prevent mixing SFW and non-SFW results
      const response = await cacheWrapAniListCatalog(
        'trending',
        `trending:sfw:${sfw}:genre:${genre || 'all'}`,
        page,
        async () => anilist.fetchTrending(page, pageSize, sfw, genre || undefined, accessToken),
        customCacheTTL,
        // The page is shared, so a reader without a token must not cache its
        // rejection over a copy a token holder could have fetched.
        { enableErrorCaching: anilistRequiresAuth() ? !!accessToken : true }
      );
      
      // Handle cached error responses
      if (response && (response as any).error) {
        logger.warn(`[AniList] Cached error for trending: ${(response as any).message}`);
        return [];
      }
      
      logger.debug(`[AniList] Fetched ${response.items.length} trending items, hasMore: ${response.hasMore}`);
      
      if (response.items.length === 0) {
        return [];
      }
      
      // Resolve AniList media IDs to Stremio metas
      const metas = await resolveAniListItemsToMetas(response.items, type, language, config, userUUID, includeVideos);
      logger.success(`[AniList] Processed ${metas.length} trending items (page ${page})`);
      return metas;
    }
    
    // Get the catalog config to retrieve username, list name and custom TTL
    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    const { username, accessToken } = await anilistListAccess(config, catalogConfig ?? { id: catalogId });
    
    // Prefer explicit listName metadata; fall back to id parsing to support older configs
    const idWithoutPrefix = catalogId.replace('anilist.', '');
    const listName = catalogConfig?.metadata?.listName
      || (idWithoutPrefix.includes('.') ? idWithoutPrefix.split('.').slice(1).join('.') : idWithoutPrefix);
    
    if (!username) {
      logger.error(`[AniList] No AniList user resolved for: ${catalogId}`);
      return [];
    }
    if (!listName) {
      logger.error(`[AniList] No list name resolved for catalog: ${catalogId}`);
      return [];
    }
    
    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
    
    // Get custom cache TTL and sort option from catalog config if specified
    const customCacheTTL = catalogConfig?.cacheTTL ?? null;
    const sortBase = catalogConfig?.sort || 'ADDED_TIME';
    const sortDirection = catalogConfig?.sortDirection || 'desc';
    
    // Combine sort and direction for AniList (e.g., ADDED_TIME + desc = ADDED_TIME_DESC)
    const sort = sortDirection === 'desc' ? `${sortBase}_DESC` : sortBase;
    
    logger.debug(`[AniList] Using sort: ${sortBase}, direction: ${sortDirection}, combined: ${sort}`);
    
    // A page fetched with a token may include private entries, so it must not
    // be shared with configs that name the same username without one.
    const cacheScope = accessToken && config.apiKeys?.anilistTokenId
      ? createHash('sha256').update(String(config.apiKeys.anilistTokenId)).digest('hex').slice(0, 12)
      : '';

    // Fetch list items from AniList API with caching
    const response = await cacheWrapAniListCatalog(
      username,
      listName,
      'all',
      async () => anilist.fetchListItems(username, listName, sort, accessToken),
      customCacheTTL,
      { enableErrorCaching: anilistRequiresAuth() ? !!accessToken : true },
      sort,
      cacheScope
    );
    
    // Handle cached error responses
    if (response && (response as any).error) {
      logger.warn(`[AniList] Cached error for list "${listName}": ${(response as any).message}`);
      return [];
    }
    
    const items = response.items.slice((page - 1) * pageSize, page * pageSize);
    logger.debug(`[AniList] Page ${page} of list "${listName}" has ${items.length} of ${response.total} items`);
    
    // Early exit for empty pages
    if (items.length === 0) {
      logger.debug(`[AniList] No items at page ${page} for list "${listName}"`);
      return [];
    }
    
    // Resolve AniList media IDs to Stremio metas
    const metas = await resolveAniListItemsToMetas(items, type, language, config, userUUID, includeVideos);
    const listedMetas = stampListedAt(metas, items, (item: any) => ({ anilist: item?.media?.id, mal: item?.media?.idMal }), (item: any) => item?.createdAt ? item.createdAt * 1000 : null);
    
    logger.success(`[AniList] Processed ${metas.length} items for catalog ${catalogId} (page ${page})`);
    return listedMetas;
    
  } catch (err: any) {
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[AniList] Error processing catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    logger.error(`Full stack trace:`, err.stack);
    return [];
  }
}

/**
 * Resolve AniList media entries to Stremio meta objects
 * Uses ID mapping to convert AniList IDs to Stremio-compatible IDs
 */
async function resolveAniListItemsToMetas(
  items: Array<{ score: number; media: any }>,
  type: string,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean
): Promise<any[]> {
  // Helper function to strip HTML tags from AniList descriptions
  const stripHtml = (html: string | null | undefined): string => {
    if (!html) return '';
    return html
      .replace(/<br\s*\/?>/gi, '\n') // Convert <br> to newlines
      .replace(/<\/?[^>]+(>|$)/g, '') // Remove all other HTML tags
      .replace(/\n\n+/g, '\n\n') // Collapse multiple newlines
      .trim();
  };

  const getStremioTypeFromFormat = (format: string | null | undefined, malId: number | null | undefined): string => {
    if (!format) return 'series';

    const formatUpper = format.toUpperCase();

    // A special mapped to a TMDB show is a series, unless Trakt lists it as a film.
    if (formatUpper === 'SPECIAL' && malId && !idMapper.getTraktAnimeMovieByMalId(malId)
      && idMapper.getMappingByMalId(malId)?.themoviedb_type === 'tv') {
      return 'series';
    }

    // Movie formats: MOVIE, SPECIAL, ONE_SHOT
    if (formatUpper === 'MOVIE' || formatUpper === 'SPECIAL' || formatUpper === 'ONE_SHOT') {
      return 'movie';
    }
    
    // Series formats: TV, TV_SHORT, OVA, ONA (and everything else defaults to series)
    // TV, TV_SHORT, OVA, ONA are all series
    return 'series';
  };

  // create new items with property mal_id and type, plus additional AniList fields
  const newItems = items.map(item => {
    const media = item.media;
    const itemType = getStremioTypeFromFormat(media.format, media.idMal) || type;
    
    // Format dates from AniList structure
    const airedFrom = media.startDate?.year 
      ? `${media.startDate.year}-${String(media.startDate.month || 1).padStart(2, '0')}-${String(media.startDate.day || 1).padStart(2, '0')}`
      : null;
    const airedTo = media.endDate?.year
      ? `${media.endDate.year}-${String(media.endDate.month || 12).padStart(2, '0')}-${String(media.endDate.day || 31).padStart(2, '0')}`
      : null;
    
    return {
      mal_id: media.idMal,
      type: itemType,
      title: media.title?.romaji,
      title_english: media.title?.english,
      year: media.seasonYear || media.startDate?.year,
      duration: media.duration ? `${media.duration} min per ep` : null,
      episodes: media.episodes,
      synopsis: stripHtml(media.description),
      images: {
        jpg: {
          large_image_url: media.coverImage?.large || media.coverImage?.medium || null
        }
      },
      aired: {
        from: airedFrom,
        to: airedTo
      },
      status: ANIME_STATUS_LABELS[media.status]
        || (airedTo ? 'Finished Airing' : media.status === 'CANCELLED' ? 'Cancelled' : 'Currently Airing')
    };
  });
  const metas= await Utils.parseAnimeCatalogMetaBatch(newItems, config, language);
  
  // Filter out null results
  let validMetas = metas.filter(meta => meta !== null);
  
  return validMetas;
}

/**
 * Get a MAL user anime list catalog (mal.userlist.<status>)
 * Fetches the connected user's list from the MAL API using their OAuth token.
 */
async function getMalUserListCatalog(
  type: string,
  catalogId: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string
): Promise<any[]> {
  try {
    const malTracker = require('./malTracker');
    const isSuggestions = catalogId === 'mal.suggestions';
    const status = catalogId.replace('mal.userlist.', '');
    if (!isSuggestions && !malTracker.MAL_USERLIST_STATUSES.includes(status)) {
      logger.error(`[MAL] Unknown user list status for catalog: ${catalogId}`);
      return [];
    }

    const accessToken = await malTracker.getValidAccessToken(userUUID, ownTokenId(config, 'mal'));
    if (!accessToken) {
      logger.warn(`[MAL] No valid access token for user ${userUUID} (catalog: ${catalogId})`);
      return [];
    }

    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
    const offset = (page - 1) * pageSize;
    const sort = catalogConfig?.sort || 'list_updated_at';
    const nsfw = !config.sfw;

    const response = isSuggestions
      ? await malTracker.fetchMalSuggestions(accessToken, offset, pageSize, nsfw)
      : await malTracker.fetchMalUserList(status, accessToken, offset, pageSize, sort, nsfw);
    logger.debug(`[MAL] Fetched ${response.items.length} items from "${isSuggestions ? 'suggestions' : status}", hasMore: ${response.hasMore}`);

    if (response.items.length === 0) {
      return [];
    }

    const newItems = response.items.map((item: any) => {
      const node = item.node || {};
      return {
        mal_id: node.id,
        type: node.media_type === 'movie' ? 'movie' : 'series',
        title: node.title,
        title_english: node.alternative_titles?.en || null,
        year: node.start_date ? parseInt(String(node.start_date).slice(0, 4), 10) : null,
        duration: node.average_episode_duration ? `${Math.round(node.average_episode_duration / 60)} min per ep` : null,
        episodes: node.num_episodes || null,
        synopsis: node.synopsis || null,
        images: {
          jpg: {
            large_image_url: node.main_picture?.large || node.main_picture?.medium || null
          }
        },
        aired: {
          from: node.start_date || null,
          to: node.end_date || null
        },
        status: ANIME_STATUS_LABELS[node.status] || (node.end_date ? 'Finished Airing' : 'Currently Airing')
      };
    });

    const metas = await Utils.parseAnimeCatalogMetaBatch(newItems, config, language);
    const listedMetas = stampListedAt(metas, response.items, (item: any) => ({ mal: item?.node?.id }), (item: any) => item?.list_status?.updated_at);
    const validMetas = listedMetas.filter((meta: any) => meta !== null);

    logger.success(`[MAL] Processed ${validMetas.length} items for catalog ${catalogId} (page ${page})`);
    return validMetas;
  } catch (err: any) {
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[MAL] Error processing user list catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    return [];
  }
}

/**
 * Get Letterboxd catalog via StremThru API
 */
async function getLetterboxdCatalog(
  type: string,
  catalogId: string,
  genreName: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    // Extract identifier from catalog ID (format: letterboxd.<identifier>)
    const identifier = catalogId.replace('letterboxd.', '');
    
    if (!identifier) {
      logger.error(`Invalid Letterboxd catalog ID: ${catalogId}`);
      return [];
    }

    // Find catalog config to determine if it's a watchlist
    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    const isWatchlist = catalogConfig?.metadata?.isWatchlist || false;

    logger.info(`Fetching Letterboxd ${isWatchlist ? 'watchlist' : 'list'}: ${identifier}, Page: ${page}`);

    // Fetch list data from StremThru
    const listTtl = catalogConfig?.cacheTTL ?? 7200;
    const listData = await cacheWrap(
      `letterboxd-list:${identifier}:${isWatchlist}:ttl:${listTtl}`,
      async () => await fetchLetterboxdList(identifier, isWatchlist),
      listTtl,
      {
        enableErrorCaching: true,
        maxRetries: 2,
        resultClassifier: (result: any, error: any, cacheKey: string) => !error && isPartialLetterboxdList(result)
          ? { type: 'PARTIAL_LIST', ttl: Math.min(listTtl, PARTIAL_LIST_TTL) }
          : classifyResultAllowEmpty(result, error, cacheKey),
      }
    );
    
    if (!listData?.data?.items) {
      logger.warn(`No items found in Letterboxd list: ${identifier}`);
      return [];
    }

    const allItems = listData.data.items;
    logger.info(`Retrieved ${allItems.length} items from Letterboxd list`);
    const partial = isPartialLetterboxdList(listData);
    let filteredItems = allItems;
    if( genreName && genreName.toLowerCase() !== 'none') {
      filteredItems = filteredItems.filter(item => item.genre_ids.includes(getLetterboxdGenreIdByName(genreName)));
    }

    // Calculate pagination - use configurable page size (supports CATALOG_LIST_ITEMS_SIZE env var)
    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
    const startIndex = (page - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    const pageItems = filteredItems.slice(startIndex, endIndex);

    if (pageItems.length === 0) {
      logger.info(`No items on page ${page} for Letterboxd list ${identifier}`);
      return partial ? ofPartialList([]) : [];
    }

    logger.debug(`Processing ${pageItems.length} items for page ${page}`);

    // Parse items using the helper function
    let metas = await parseLetterboxdItems(
      pageItems,
      type,
      language,
      config,
      includeVideos
    );

    logger.debug(`Successfully processed ${metas.length} Letterboxd items`);
    // No count yet: one of the part held so far would end the list there.
    if (partial) return ofPartialList(metas);
    const shown = filteredItems.filter(hasUsableId);
    const shows = shown.filter((item: any) => item.type === 'show').length;
    return withListedByType(metas, { Movie: shown.length - shows, Series: shows });
  } catch (error: any) {
    logger.error(`Error in getLetterboxdCatalog: ${error.message}`);
    logger.error(`Stack trace:`, error.stack);
    return [];
  }
}

type SimklDiscoverMediaType = 'movies' | 'shows' | 'anime';

function sanitizeSimklDiscoverParams(
  rawParams: any,
  catalogType: string
): {
  media: SimklDiscoverMediaType;
  genre: string;
  type: string;
  country?: string;
  network?: string;
  year: string;
  sort: string;
} {
  const normalize = (value: any): string => {
    if (typeof value !== 'string') return '';
    return value.trim().toLowerCase();
  };

  const rawMedia = normalize(rawParams?.media);
  const defaultMedia: SimklDiscoverMediaType = catalogType === 'movie'
    ? 'movies'
    : catalogType === 'anime'
      ? 'anime'
      : 'shows';
  const media: SimklDiscoverMediaType = rawMedia === 'movies' || rawMedia === 'shows' || rawMedia === 'anime'
    ? rawMedia
    : defaultMedia;

  const movieGenres = new Set([
    'all', 'action', 'adventure', 'animation', 'comedy', 'crime', 'documentary', 'drama', 'family', 'fantasy',
    'history', 'horror', 'music', 'mystery', 'romance', 'science-fiction', 'thriller', 'tv-movie', 'war', 'western'
  ]);
  const tvGenres = new Set([
    'all', 'action', 'adventure', 'animation', 'awards-show', 'children', 'comedy', 'crime', 'documentary', 'drama',
    'family', 'fantasy', 'food', 'game-show', 'history', 'home-and-garden', 'horror', 'indie', 'korean-drama',
    'martial-arts', 'mini-series', 'musical', 'mystery', 'news', 'podcast', 'reality', 'romance', 'science-fiction',
    'soap', 'special-interest', 'sport', 'suspense', 'talk-show', 'thriller', 'travel', 'video-game-play', 'war', 'western'
  ]);
  const animeGenres = new Set([
    'all', 'action', 'adventure', 'comedy', 'drama', 'ecchi', 'educational', 'fantasy', 'gag-humor', 'gore', 'harem',
    'historical', 'horror', 'idol', 'isekai', 'josei', 'kids', 'magic', 'martial-arts', 'mecha', 'military', 'music',
    'mystery', 'mythology', 'parody', 'psychological', 'racing', 'reincarnation', 'romance', 'samurai', 'school',
    'sci-fi', 'seinen', 'shoujo', 'shoujo-ai', 'shounen', 'shounen-ai', 'slice-of-life', 'space', 'sports',
    'strategy-game', 'super-power', 'supernatural', 'thriller', 'vampire', 'yaoi', 'yuri'
  ]);

  const movieSorts = new Set(['popular-this-week', 'popular-this-month', 'rank', 'votes', 'budget', 'revenue', 'release-date', 'most-anticipated', 'a-z', 'z-a']);
  const tvAnimeSorts = new Set(['popular-today', 'popular-this-week', 'popular-this-month', 'rank', 'votes', 'release-date', 'last-air-date', 'a-z', 'z-a']);

  const movieYears = new Set(['this-week', 'this-month', 'this-year', '2019', '2018', '2017', '2016', '2015', '2014', '2013', '2012', '2011', '2010s', '2000s', '1990s', '1980s', '1970s', '1960s']);
  const tvAnimeYears = new Set(['all-years', 'today', 'this-week', 'this-month', 'this-year', '2019', '2018', '2017', '2016', '2015', '2014', '2013', '2012', '2011', '2010s', '2000s', '1990s', '1980s', '1970s', '1960s']);

  const tvTypes = new Set(['all-types', 'tv-shows', 'entertainment', 'documentaries', 'animation-filter']);
  const animeTypes = new Set(['all-types', 'series', 'movies', 'ovas', 'onas']);

  const movieCountries = new Set(['all', 'us', 'uk', 'ca', 'kr']);
  const tvCountries = new Set(['all', 'us', 'uk', 'ca', 'kr', 'jp']);

  const tvNetworks = new Set([
    'all-networks', 'netflix', 'disney', 'peacock', 'appletv', 'quibi', 'cbs', 'abc', 'fox', 'cw', 'hbo', 'showtime',
    'usa', 'syfy', 'tnt', 'fx', 'amc', 'abcfam', 'showcase', 'starz', 'mtv', 'lifetime', 'ae', 'tvland'
  ]);
  const animeNetworks = new Set([
    'all-networks', 'tvtokyo', 'tokyomx', 'fujitv', 'tokyobroadcastingsystem', 'tvasahi', 'wowow', 'ntv', 'atx',
    'ctc', 'nhk', 'mbs', 'animax', 'cartoonnetwork', 'abc'
  ]);

  const pick = (value: string, allowed: Set<string>, fallback: string): string => {
    if (!value) return fallback;
    return allowed.has(value) ? value : fallback;
  };

  const genre = media === 'movies'
    ? pick(normalize(rawParams?.genre), movieGenres, 'all')
    : media === 'shows'
      ? pick(normalize(rawParams?.genre), tvGenres, 'all')
      : pick(normalize(rawParams?.genre), animeGenres, 'all');

  const type = media === 'movies'
    ? 'all-types'
    : media === 'shows'
      ? pick(normalize(rawParams?.type), tvTypes, 'all-types')
      : pick(normalize(rawParams?.type), animeTypes, 'all-types');

  const year = media === 'movies'
    ? pick(normalize(rawParams?.year), movieYears, 'this-year')
    : pick(normalize(rawParams?.year), tvAnimeYears, 'all-years');

  const sort = media === 'movies'
    ? pick(normalize(rawParams?.sort), movieSorts, 'popular-this-week')
    : pick(normalize(rawParams?.sort), tvAnimeSorts, 'popular-today');

  if (media === 'movies') {
    return {
      media,
      genre,
      type,
      country: pick(normalize(rawParams?.country), movieCountries, 'all'),
      year,
      sort,
    };
  }

  if (media === 'shows') {
    return {
      media,
      genre,
      type,
      country: pick(normalize(rawParams?.country), tvCountries, 'all'),
      network: pick(normalize(rawParams?.network), tvNetworks, 'all-networks'),
      year,
      sort,
    };
  }

  return {
    media,
    genre,
    type,
    network: pick(normalize(rawParams?.network), animeNetworks, 'all-networks'),
    year,
    sort,
  };
}

/**
 * Get Simkl catalog items
 * Handles 'simkl.*' catalog IDs (e.g., simkl.trending.movies, simkl.trending.shows, simkl.trending.anime)
 */
async function getMovieLensCatalog(
  type: string,
  catalogId: string,
  genre: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    if (type !== 'movie') return [];
    const credId = config.apiKeys?.movieLensCredId;
    if (!credId) {
      logger.warn(`[MovieLens] Catalog ${catalogId} requested but no MovieLens account is connected`);
      return [];
    }

    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
    const ttl = catalogConfig?.cacheTTL !== undefined
      ? catalogConfig.cacheTTL
      : parseInt(process.env.MOVIELENS_CATALOG_TTL_SECONDS || '3600', 10);
    const genreName = genre && genre.toLowerCase() !== 'none' ? genre.toLowerCase() : undefined;

    const isList = catalogId.startsWith('movielens.list.');
    const isWatchlist = catalogId === 'movielens.watchlist';
    // Older ids such as movielens.toppicks are explore catalogs too.
    const isExplore = isMovieLensExploreId(catalogId);
    if (!isList && !isWatchlist && !isExplore) {
      logger.warn(`[MovieLens] Unknown catalog id ${catalogId}`);
      return [];
    }

    const metadata: any = catalogConfig?.metadata || {};
    const sortBy = metadata.sortBy || 'prediction';
    const minYear = metadata.minYear;
    const maxYear = metadata.maxYear;
    const minPop = metadata.minPop ?? (sortBy === 'avgRating' ? 100 : sortBy === 'releaseDate' ? 20 : undefined);
    const maxDaysAgo = metadata.maxDaysAgo;
    // Explore catalogs never show unreleased titles unless the catalog says otherwise.
    // The API ignores maxYear whenever maxFutureDays is present, so a maxYear wins.
    const maxFutureDays = maxYear
      ? undefined
      : (metadata.maxFutureDays ?? 0);
    const sortDirection = metadata.sortDirection;
    // Sorting by your own rating (or its date) means "only titles you rated".
    const ratedOnly = sortBy === 'userRating' || sortBy === 'userRatedDate';
    const includeRated = ratedOnly || metadata.includeRated === true;
    const hasRated: 'yes' | 'no' | undefined = ratedOnly ? 'yes' : (includeRated ? undefined : 'no');
    const ratedKey = ratedOnly ? 'ronly' : (includeRated ? 'r1' : 'r0');
    let tag = String(metadata.tags || '')
      .split(',').map((s: string) => s.trim()).filter(Boolean).join(',') || undefined;

    if (!tag && isExplore) {
      const metaTtl = parseInt(
        process.env.MOVIELENS_USERMETA_TTL_SECONDS || process.env.MOVIELENS_GROUPTAGS_TTL_SECONDS || '43200', 10);
      const userMeta: any = await cacheWrapGlobal(`movielens-usermeta:${credId}`,
        () => movielens.getUserMeta(credId), metaTtl);
      if (userMeta?.engineId === 'bard' && Array.isArray(userMeta.groupTags) && userMeta.groupTags.length) {
        tag = userMeta.groupTags.map((t: string) => t.trim()).filter(Boolean).join(',');
      }
    }

    const filterKey = `${sortBy}:${sortDirection || ''}:${tag || ''}:${minYear || ''}:${maxYear || ''}:${minPop || ''}:${maxFutureDays ?? ''}:${maxDaysAgo || ''}:${ratedKey}`;
    const cacheKey = `movielens-catalog:${credId}:${catalogId}:${genreName || 'all'}:${filterKey}:${page}:${pageSize}`;
    const items = await cacheWrapGlobal(cacheKey, async () => {
      if (isList) {
        const listId = catalogId.slice('movielens.list.'.length);
        const listUserId = catalogConfig?.metadata?.listUserId;
        if (!listUserId) return [];
        const offset = (page - 1) * pageSize;
        const need = offset + pageSize;
        const maxListPages = parseInt(process.env.MOVIELENS_LIST_MAX_PAGES || '50', 10);
        const collected: any[] = [];
        let serverPageSize: number | null = null;
        for (let lp = 1; lp <= maxListPages; lp++) {
          const lpItems = await movielens.getListItems(credId, listUserId, listId, { page: lp });
          if (!Array.isArray(lpItems) || lpItems.length === 0) break;
          if (serverPageSize === null) serverPageSize = lpItems.length;
          collected.push(...lpItems);
          if (collected.length >= need || lpItems.length < serverPageSize) break;
        }
        return collected.slice(offset, offset + pageSize);
      }
      if (isWatchlist) {
        return movielens.wishlist(credId, { genre: genreName, page, pageSize });
      }
      return movielens.explore(credId, {
        hasRated, sortBy, sortDirection, tag, genre: genreName, minYear, maxYear, minPop, maxFutureDays, maxDaysAgo, page, pageSize,
      });
    }, ttl, { resultClassifier: classifyResultAllowEmpty, sourceList: true });
    const windowItems = Array.isArray(items) ? items : [];

    const mdblistShaped = windowItems
      .map((r: any) => {
        const m = r?.movie || {};
        if (!m.tmdbMovieId) return null;
        return { mediatype: 'movie', id: m.tmdbMovieId, title: m.title };
      })
      .filter(Boolean);

    const metas = await parseMDBListItems(mdblistShaped, 'movie', language, config, includeVideos);
    logger.info(`[MovieLens] ${catalogId} page ${page} (genre: ${genreName || 'all'}): ${metas.length} metas`);
    return metas;
  } catch (error: any) {
    logger.error(`[MovieLens] Catalog ${catalogId} failed: ${error.message}`);
    return [];
  }
}

async function getSimklCatalog(
  type: string,
  catalogId: string,
  genre: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false,
  skip?: number
): Promise<any[]> {
  try {
    logger.info(`[Simkl] Fetching catalog: ${catalogId}, Type: ${type}, Page: ${page}`);
    
    const catalogConfig = config.catalogs?.find(c => c.id === catalogId);
    
    // For watchlists, use default pageSize (Simkl doesn't support pagination, we do local pagination)
    // For trending, use configured pageSize
    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20')
    const discoverPageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');

    if (catalogId === 'simkl.upnext' || catalogId === 'simkl.upnext.anime') {
      const animeOnly = catalogId === 'simkl.upnext.anime';
      if (type === 'movie') {
        logger.info(`[Simkl Up Next] Type ${type} requested, returning empty (episodes only)`);
        return [];
      }

      const tokenId = (config.apiKeys as any)?.simklTokenId;
      if (!tokenId) {
        logger.error(`[Simkl Up Next] No Simkl token ID found`);
        return [];
      }
      const token = await getSimklToken(tokenId);
      const accessToken = token?.access_token;
      if (!accessToken) {
        logger.error(`[Simkl Up Next] Failed to get Simkl access token`);
        return [];
      }

      const upNextStart = Date.now();
      const buckets: Array<'shows' | 'anime'> = animeOnly
        ? ['anime']
        : (catalogConfig?.metadata?.includeAnimeInUpNext !== false ? ['shows', 'anime'] : ['shows']);
      // No TTL override: the shared watching blob is invalidated by the activity
      // check, and this catalog's short TTL would shrink it for the watchlist too.
      const allItems = await fetchSimklUpNextItems(accessToken, config, buckets, catalogConfig?.metadata?.upNextSort === 'aired' ? 'aired' : 'watched');

      const startIndex = (page - 1) * pageSize;
      const pageItems = allItems.slice(startIndex, startIndex + pageSize);
      if (pageItems.length === 0) {
        logger.info(`[Simkl Up Next] No items at page ${page}`);
        return [];
      }

      const useShowPoster = catalogConfig?.metadata?.useShowPosterForUpNext === true;
      const metas = await parseSimklUpNextItems(pageItems, config, userUUID, useShowPoster);
      logger.success(`[Simkl Up Next] Processed ${metas.length} items (page ${page}) in ${Date.now() - upNextStart}ms`);
      return metas;
    }

    let response: any;
    let listMediaType: string | undefined;
    // Set by the catalogs that know the length of the whole list.
    let listedTotal: number | undefined;

    if (catalogId.startsWith('simkl.discover.')) {
      const discoverMetadata = catalogConfig?.metadata?.discover || {};
      const rawParams = discoverMetadata?.params || catalogConfig?.metadata?.discoverParams || {};
      let genreName = genre;
      const discoverParams = sanitizeSimklDiscoverParams(rawParams, type);
      if(!genreName || genreName.toLowerCase() === 'none') genreName = 'all';
      if(genreName !=discoverParams.genre){
        discoverParams.genre = genreName;
      }
      logger.debug(`[Simkl Discover] Fetching with params: ${JSON.stringify(discoverParams)}`);

      const result = await fetchSimklGenreItems(
        discoverParams.media,
        discoverParams,
        page,
        discoverPageSize,
        catalogConfig?.cacheTTL
      );

      response = { items: result.items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId === 'simkl.trending.movies') {
      const interval: 'today' | 'week' | 'month' = (genre && ['today', 'week', 'month'].includes(genre.toLowerCase()) 
        ? genre.toLowerCase() as 'today' | 'week' | 'month'
        : (catalogConfig?.metadata?.interval as 'today' | 'week' | 'month')) || 'today';
      logger.debug(`[Simkl] Fetching trending movies (interval: ${interval}, pageSize: ${pageSize})`);
      const result = await fetchSimklTrendingItems('movies', interval, page, pageSize, catalogConfig?.cacheTTL);
      const items = (result.items as any[]).filter((it: any) => {
        const ids = it.ids || {};
        const ok = !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.simkl || ids.simkl_id);
        if (!ok) logger.debug(`[Simkl] Skipping trending item with only simkl ID: ${it.title || 'Unknown'}`);
        return ok;
      });
      response = { items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId === 'simkl.trending.shows') {
      const interval: 'today' | 'week' | 'month' = (genre && ['today', 'week', 'month'].includes(genre.toLowerCase()) 
        ? genre.toLowerCase() as 'today' | 'week' | 'month'
        : (catalogConfig?.metadata?.interval as 'today' | 'week' | 'month')) || 'today';
      logger.debug(`[Simkl] Fetching trending shows (interval: ${interval}, pageSize: ${pageSize})`);
      const result = await fetchSimklTrendingItems('shows', interval, page, pageSize, catalogConfig?.cacheTTL);
      const items = (result.items as any[]).filter((it: any) => {
        const ids = it.ids || {};
        const ok = !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.simkl || ids.simkl_id);
        if (!ok) logger.debug(`[Simkl] Skipping trending item with only simkl ID: ${JSON.stringify(it)}`);
        return ok;
      });
      response = { items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId === 'simkl.trending.anime') {
      const interval: 'today' | 'week' | 'month' = (genre && ['today', 'week', 'month'].includes(genre.toLowerCase()) 
        ? genre.toLowerCase() as 'today' | 'week' | 'month'
        : (catalogConfig?.metadata?.interval as 'today' | 'week' | 'month')) || 'today';
      logger.debug(`[Simkl] Fetching trending anime (interval: ${interval}, pageSize: ${pageSize})`);
      const result = await fetchSimklTrendingItems('anime', interval, page, pageSize, catalogConfig?.cacheTTL);
      const items = (result.items as any[]).filter((it: any) => {
        const ids = it.ids || {};
        const ok = !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.anilist || ids.kitsu || ids.anidb || ids.simkl || ids.simkl_id);
        if (!ok) logger.debug(`[Simkl] Skipping trending anime item with only simkl ID: ${JSON.stringify(it)}`);
        return ok;
      });
      response = { items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId.startsWith('simkl.recipe.')) {
      const parts = catalogId.split('.');
      const recipe = parts[2];
      const recipeType = (parts[3] || 'movies') as 'movies' | 'shows' | 'anime';
      const interval: 'today' | 'week' | 'month' = (genre && ['today', 'week', 'month'].includes(genre.toLowerCase())
        ? genre.toLowerCase() as 'today' | 'week' | 'month'
        : (catalogConfig?.metadata?.interval as 'today' | 'week' | 'month')) || 'week';
      logger.debug(`[Simkl] Fetching recipe ${recipe} (${recipeType}, interval: ${interval}, pageSize: ${pageSize})`);
      const result = await fetchSimklRecipeItems(recipe, recipeType, interval, page, pageSize, catalogConfig?.cacheTTL);
      const items = (result.items as any[]).filter((it: any) => {
        const ids = it.ids || {};
        return !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.anilist || ids.kitsu || ids.anidb || ids.simkl || ids.simkl_id);
      });
      response = { items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId === 'simkl.dvd.movies') {
      logger.debug(`[Simkl] Fetching latest DVD movie releases (pageSize: ${pageSize})`);
      const result = await fetchSimklDvdReleases(page, pageSize, catalogConfig?.cacheTTL);
      const items = (result.items as any[]).filter((it: any) => {
        const ids = it.ids || {};
        const ok = !!(ids.imdb || ids.tmdb || ids.tvdb || ids.simkl || ids.simkl_id);
        if (!ok) logger.debug(`[Simkl] Skipping DVD release item with only simkl ID: ${it.title || 'Unknown'}`);
        return ok;
      });
      response = { items, hasMore: result.hasMore, totalItems: result.totalItems };
    } else if (catalogId.startsWith('simkl.calendar')) {
      // Simkl Calendar - Shows airing soon
      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20');
      
      // Get timezone from config or default to UTC
      const timezone = config.timezone || process.env.TZ || 'UTC';
      
      // Get configured days (1-7), default to 1 if not set
      const days = catalogConfig?.metadata?.airingSoonDays || 1;
      const clampedDays = Math.max(1, Math.min(7, days));
      
      // Determine type
      let calendarType: 'all' | 'anime' | 'series' = 'all';
      if (catalogId === 'simkl.calendar.anime') {
        calendarType = 'anime';
      } else if (catalogId === 'simkl.calendar.series') {
        calendarType = 'series';
      }
      
      logger.debug(`[Simkl] Fetching calendar items (type: ${calendarType}, days: ${clampedDays}, timezone: ${timezone}, page: ${page})`);
      
      // Fetch calendar items (fetches all items for the period)
      const result = await fetchSimklCalendarItems(clampedDays, timezone, catalogConfig?.cacheTTL, calendarType);
      
      // Filter out items with no IDs before pagination
      const validItems = result.items.filter((it: any) => {
        const ids = it.ids || {};
        const ok = !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.simkl || ids.simkl_id);
        if (!ok) logger.debug(`[Simkl] Skipping calendar item with only simkl ID: ${it.title || 'Unknown'}`);
        return ok;
      });
      
      // Local pagination
      const globalItemIndex = (page - 1) * pageSize;
      const endIndex = globalItemIndex + pageSize;
      const paginatedItems = validItems.slice(globalItemIndex, endIndex);
      const hasMore = endIndex < validItems.length;
      
      logger.debug(`[Simkl] Local pagination: ${validItems.length} total valid items, showing ${globalItemIndex}-${Math.min(endIndex, validItems.length)} (hasMore: ${hasMore})`);
      
      response = { items: paginatedItems, hasMore };
    } 
    else if (catalogId.startsWith('simkl.watchlist.')) {
      const parts = catalogId.split('.');
      if (parts.length === 4) {
        const listTypes: Array<'movies' | 'shows' | 'anime'> = parts[2] === 'all'
          ? ['movies', 'shows', 'anime']
          : [parts[2] as 'movies' | 'shows' | 'anime'];
        const status = parts[3] as 'watching' | 'plantowatch' | 'hold' | 'completed' | 'dropped';
        
        const tokenId = (config.apiKeys as any)?.simklTokenId;
        if (!tokenId) {
          logger.error(`[Simkl] No Simkl token ID found for watchlist catalog`);
          return [];
        }
        
        const token = await getSimklToken(tokenId);
        const accessToken = token?.access_token;
        if (!accessToken) {
          logger.error(`[Simkl] Failed to get Simkl access token for watchlist catalog`);
          return [];
        }
        
        logger.debug(`[Simkl] Fetching watchlist ${parts[2]}/${status} (all items, local pagination)`);

        // No TTL override: this blob is shared across every catalog on the same status
        // and is invalidated by the activity check, so a catalog's own (much shorter)
        // TTL would expire it early and force a full re-sync instead of a delta.
        const fetched = await Promise.all(listTypes.map(async (watchlistType) => {
          const result = await fetchSimklWatchlistItems(accessToken, watchlistType, status, undefined, config);
          return result.items.map((item: any) => ({ watchlistType, item }));
        }));
        
        // Filter and map items
        let allItems = fetched.flat()
          .map(({ watchlistType, item }: { watchlistType: 'movies' | 'shows' | 'anime'; item: any }) => {
            const media = item.show || item.movie || item.anime || item;
            const ids = media.ids || {};
            
            const hasValidId = watchlistType === 'anime'
              ? !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.anilist || ids.kitsu || ids.anidb || ids.simkl || ids.simkl_id)
              : !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.simkl || ids.simkl_id);
            if (!hasValidId) {
              logger.debug(`[Simkl] Skipping watchlist item with only simkl ID: ${media.title || 'Unknown'}`);
              return null;
            }
            let itemType: 'movie' | 'series';
            if (watchlistType === 'anime' && item.anime_type) {
              itemType = (item.anime_type === 'movie' || item.anime_type === 'ona') ? 'movie' : 'series';
            } else {
              itemType = watchlistType === 'movies' ? 'movie' : 'series';
            }
            
            return {
              type: itemType,
              ...media,
              simkl_list_type: watchlistType,
              simkl_status: item.status,
              simkl_added_to_watchlist_at: item.added_to_watchlist_at,
              simkl_rating: item.user_rating,
              simkl_last_watched: item.last_watched,
              simkl_last_watched_at: item.last_watched_at,
              simkl_next_to_watch: item.next_to_watch,
              simkl_watched_episodes_count: item.watched_episodes_count,
              simkl_total_episodes_count: item.total_episodes_count,
              simkl_not_aired_episodes_count: item.not_aired_episodes_count
            };
          })
          .filter((item: any) => item !== null); // Remove null items

        if (status === 'watching' && listTypes.some(t => t !== 'movies')) {
          const beforeCount = allItems.length;
          allItems = allItems.filter((item: any) => {
            if (item.simkl_next_to_watch) return true;

            const watched = item.simkl_watched_episodes_count;
            const total = item.simkl_total_episodes_count;
            const notAired = item.simkl_not_aired_episodes_count || 0;
            if (typeof watched === 'number' && typeof total === 'number') {
              const availableEpisodes = total - notAired;
              return watched < availableEpisodes;
            }

            // If we can't determine, keep the item
            return true;
          });
          if (beforeCount !== allItems.length) {
            logger.debug(`[Simkl] Filtered ${beforeCount - allItems.length} fully caught-up shows from watching list (${allItems.length} remaining with unwatched episodes)`);
          }
        }

        const watchlistSort = catalogConfig?.metadata?.watchlistSort;
        if (watchlistSort === 'released' || watchlistSort === 'released_asc') {
          allItems = await sortSimklItemsByRelease(allItems, watchlistSort === 'released_asc');
        } else if (watchlistSort === 'added' || listTypes.length > 1) {
          allItems = sortSimklItemsByActivity(allItems, watchlistSort === 'added' || status === 'plantowatch' || status === 'hold' ? 'added' : 'watched');
        }
        
        const globalItemIndex = (page - 1) * pageSize;
        const endIndex = globalItemIndex + pageSize;
        const paginatedItems = allItems.slice(globalItemIndex, endIndex);
        const hasMore = endIndex < allItems.length;
        listedTotal = allItems.length;

        logger.debug(`[Simkl] Local pagination: ${allItems.length} total items, showing ${globalItemIndex}-${Math.min(endIndex, allItems.length)} (hasMore: ${hasMore})`);
        
        response = { items: paginatedItems, hasMore };
      } else {
        logger.warn(`[Simkl] Invalid watchlist catalog ID format: ${catalogId}`);
        return [];
      }
    } else if (catalogId.startsWith('simkl.list.')) {
      const listId = catalogId.slice('simkl.list.'.length);
      const tokenId = (config.apiKeys as any)?.simklTokenId;
      const token = tokenId ? await getSimklToken(tokenId) : null;
      if (!token?.access_token) {
        logger.warn(`[Simkl] List ${listId} needs a connected Simkl account`);
        return [];
      }
      const result = await fetchSimklListPage(token.access_token, listId, page, pageSize);
      if (result.error === 'needs_v2') {
        logger.warn(`[Simkl] List ${listId} needs a V2 connection; reconnect Simkl to read custom lists`);
        return [];
      }
      if (result.error === 'premium_only') {
        logger.warn(`[Simkl] List ${listId} needs a Simkl PRO or VIP account`);
        return [];
      }
      listMediaType = result.list?.media_type || catalogConfig?.metadata?.mediatype;
      const items = result.items
        .filter((it: any) => {
          const ids = it.ids || {};
          return !!(ids.imdb || ids.tmdb || ids.tvdb || ids.mal || ids.anilist || ids.kitsu || ids.anidb || ids.simkl || ids.simkl_id);
        })
        .map((it: any) => ({
          ...it,
          type: it.type === 'movie' || it.anime_type === 'movie' ? 'movie' : 'series',
        }));
      response = { items, hasMore: result.hasMore };
      // Known once the page falls in the list's last block, less what this page dropped.
      if (result.totalItems !== undefined) listedTotal = result.totalItems - (result.items.length - items.length);
    } else {
      logger.warn(`[Simkl] Unknown catalog ID: ${catalogId}`);
      return [];
    }
    
    // Early exit for empty pages
    if (!response.hasMore && response.items.length === 0) {
      logger.debug(`[Simkl] No more items at page ${page}`);
      return [];
    }
    
    const isAnimeCatalog = catalogId === 'simkl.trending.anime'
      || catalogId.startsWith('simkl.watchlist.anime.')
      || catalogId === 'simkl.calendar'
      || catalogId === 'simkl.calendar.anime'
      || catalogId.startsWith('simkl.discover.anime.')
      || (catalogId.startsWith('simkl.recipe.') && catalogId.endsWith('.anime'))
      || listMediaType === 'anime';
    const parseStart = Date.now();
    let metas = catalogId.startsWith('simkl.watchlist.all.')
      ? (await Promise.all(response.items.map((item: any) => parseSimklItems([item], item.type, config, userUUID, includeVideos, item.simkl_list_type === 'anime')))).flat()
      : await parseSimklItems(response.items, type as 'movie' | 'series', config, userUUID, includeVideos, isAnimeCatalog);
    metas = stampListedAt(metas, response.items, (item: any) => item?.ids ?? {}, (item: any) => item?.simkl_added_to_watchlist_at);
    const parseTime = Date.now() - parseStart;
    logger.info(`[Simkl] parseSimklItems took ${parseTime}ms for ${response.items.length} items`);
    
    logger.success(`[Simkl] Processed ${metas.length} items for catalog ${catalogId} (page ${page})`);
    return withListedTotal(metas, listedTotal);
    
  } catch (err: any) {
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[Simkl] Error processing catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    logger.error(`Full stack trace:`, err.stack);
    return [];
  }
}

async function getFlixPatrolCatalog(
  type: string,
  catalogId: string,
  genre: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    if (page > 1) return [];

    const parts = catalogId.split('.');
    if (parts.length < 4) {
      logger.error(`Invalid FlixPatrol catalog ID: ${catalogId}`);
      return [];
    }

    const service = parts[1];
    const countryCode = parts[2];
    const mediaType = parts[3]; // 'movie', 'series', or 'all'
    const variantId = parts[4]; // optional language/qualifier variant, e.g. 'hi'

    const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId);
    const countrySlug = catalogConfig?.metadata?.countrySlug || countryCode;

    logger.info(`[FlixPatrol] Fetching top 10: service=${service}, country=${countrySlug}, type=${mediaType}${variantId ? `, variant=${variantId}` : ''}`);

    let metas = await getFlixPatrolMetas(service, countrySlug, mediaType, language, config, includeVideos, variantId);

    logger.success(`[FlixPatrol] Processed ${metas.length} items for catalog ${catalogId}`);
    return metas;

  } catch (err: any) {
    const errorLine = err.stack?.split('\n')[1]?.trim() || 'unknown';
    logger.error(`[FlixPatrol] Error processing catalog ${catalogId}: ${err.message}`);
    logger.error(`Error at: ${errorLine}`);
    return [];
  }
}

async function getLumiereCatalog(
  type: string,
  catalogId: string,
  genre: string,
  page: number,
  language: string,
  config: UserConfig,
  includeVideos: boolean = false
): Promise<any[]> {
  try {
    const list = lumiereListOf(catalogId);
    const baseUrl = lumiereApiBase();
    if (!list || !baseUrl || (type !== 'movie' && type !== 'series')) return [];

    const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId && c.type === type);
    const ttl = Number.isFinite(catalogConfig?.cacheTTL) && catalogConfig.cacheTTL >= 0 ? catalogConfig.cacheTTL : CATALOG_TTL();
    const timeoutMs = parseInt(getSetting('LUMIERE_SEARCH_TIMEOUT_MS'), 10) || 5000;
    const genreSlug = genre && genre.toLowerCase() !== 'none' ? genre.toLowerCase() : '';

    const fetchIds = () => fetchLumiereList(baseUrl, list, type, genreSlug, timeoutMs);
    const ids: string[] = ttl > 0
      ? await cacheWrapGlobal(`lumiere-list:${list}:${type}:${genreSlug || 'all'}:ttl:${ttl}`, fetchIds, ttl, { resultClassifier: classifyResultAllowEmpty })
      : await fetchIds();

    const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
    const pageIds = (ids || []).slice((page - 1) * pageSize, page * pageSize);
    const metas = await mapWithLimit(pageIds, async (imdbId: string) => {
      try {
        const result = await cacheWrapMetaSmart(config.userUUID || '', imdbId, async () => {
          return await getMeta(type, language, imdbId, config, config.userUUID || '', includeVideos);
        }, undefined, { enableErrorCaching: true, maxRetries: 2, config }, type as any, includeVideos);
        return result?.meta || null;
      } catch (error: any) {
        logger.error(`[LumiereDB] Error getting meta for ${imdbId}: ${error.message}`);
        return null;
      }
    });

    logger.info(`[LumiereDB] ${catalogId} ${type} page ${page} (genre: ${genreSlug || 'all'}): ${metas.filter(Boolean).length} metas`);
    return metas.filter(Boolean);
  } catch (error: any) {
    logger.error(`[LumiereDB] Catalog ${catalogId} failed: ${error.message}`);
    return [];
  }
}

function publicMetaDBListTtl(catalogConfig: any): number {
  const own = catalogConfig?.cacheTTL;
  return typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : Number(getSetting('CATALOG_TTL')) || 24 * 60 * 60;
}

async function getPublicMetaDBCatalog(
  type: string,
  catalogId: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string
): Promise<any[]> {
  try {
    const apiKey = config.apiKeys?.publicmetadb;
    if (!apiKey) {
      logger.warn('[PublicMetaDB] No API key configured');
      return [];
    }

    const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId);
    const useShowPoster = catalogConfig?.metadata?.useShowPosterForUpNext ?? false;

    if (catalogId === 'publicmetadb.upnext') {
      if (page > 1) return [];
      const items = await fetchResume(apiKey);
      let metas = await parseResumeItems(items, type, language, config, useShowPoster);
      logger.success(`[PublicMetaDB] Up Next: ${metas.length} items`);
      return metas;
    }

    if (catalogId === WATCHLIST_CATALOG_ID || catalogId.startsWith('publicmetadb.list.')) {
      const listId = await publicMetaDBListId(config, catalogId);
      if (!listId) return [];
      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
      const listType = catalogId === WATCHLIST_CATALOG_ID ? 'watchlist' : await publicMetaDBListType(config, catalogId);
      const data = await fetchListPage(apiKey, listId, page, pageSize, listType === 'watchlist', publicMetaDBListTtl(catalogConfig)).catch((error: any): { items: any[]; total?: number } => {
        if (!String(error?.message || '').includes('403')) throw error;
        logger.warn(`[PublicMetaDB] List ${listId} is not on this account; it is a row left over from an older configuration. Remove it, or reinstall the addon in the client.`);
        return { items: [] };
      });
      let metas = await parseListItems(data.items || [], type, language, config);
      metas = stampListedAt(metas, data.items || [], (item: any) => ({ tmdb: item?.tmdb_id }), (item: any) => item?.created);
      logger.success(`[PublicMetaDB] ${listType === 'watchlist' ? 'Watchlist' : 'List'} ${listId}: ${metas.length} items (page ${page})`);
      // The list counts films and shows together, which only an `all` catalog serves.
      if (type === 'all') withListedTotal(metas, data.total);
      return metas;
    }

    if (catalogId.startsWith('publicmetadb.public.')) {
      const listId = catalogId.slice('publicmetadb.public.'.length);
      const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
      const data = await fetchListPage(apiKey, listId, page, pageSize, false, publicMetaDBListTtl(catalogConfig));
      let metas = await parseListItems(data.items || [], type, language, config);
      metas = stampListedAt(metas, data.items || [], (item: any) => ({ tmdb: item?.tmdb_id }), (item: any) => item?.created);
      logger.success(`[PublicMetaDB] Public list ${listId}: ${metas.length} items (page ${page})`);
      if (type === 'all') withListedTotal(metas, data.total);
      return metas;
    }

    if (catalogId.startsWith('publicmetadb.pick.')) {
      const pickId = catalogId.replace('publicmetadb.pick.', '');
      if (page > 5) return [];
      const data = await fetchPickItems(apiKey, pickId, page);
      let metas = await parsePickItems(data.items || [], type, language, config);
      logger.success(`[PublicMetaDB] Pick ${pickId}: ${metas.length} items (page ${page})`);
      return metas;
    }

    logger.warn(`[PublicMetaDB] Unknown catalog: ${catalogId}`);
    return [];
  } catch (err: any) {
    logger.error(`[PublicMetaDB] Error processing catalog ${catalogId}: ${err.message}`);
    return [];
  }
}

async function buildCatalogCacheArgs(
  catalogId: string,
  catalogType: string,
  page: number,
  genre: string | null,
  config: UserConfig
): Promise<Record<string, any>> {
  const args: Record<string, any> = {};
  if (genre) args.genre = genre;
  const catCfg = (config.catalogs as any[])?.find((c: any) => c.id === catalogId && c.type === catalogType);
  applyCatalogKeyArgs(args, catalogId, catCfg, config);
  if (page > 1) args.page = page;
  return applyCatalogKeyStamps(args, catalogId, catCfg, config);
}

async function getMergedCatalog(
  type: string,
  catalogId: string,
  genre: string,
  page: number,
  language: string,
  config: UserConfig,
  userUUID: string,
  includeVideos: boolean = false,
  skip?: number
): Promise<any[]> {
  const catalogConfig = config.catalogs?.find((c: any) => c.id === catalogId);
  if (!catalogConfig) {
    logger.warn(`[Merged] Catalog config not found for ${catalogId}`);
    return [];
  }
  const sources = (catalogConfig as any).metadata?.mergedSources;
  if (!sources || sources.length === 0) {
    logger.warn(`[Merged] No sources defined for ${catalogId}`);
    return [];
  }
  const mergeMode = mergeModeOf((catalogConfig as any).metadata?.mergeMode, MERGED_CATALOG_MODE);
  // A merge filtered by source serves the source its filter names on its own, unfiltered; None is the whole merge.
  const picked = (catalogConfig as any).metadata?.filterBySource
    ? sourceForFilter(sourceFilterOptions(sources, config.catalogs as any[]), genre)
    : null;
  const sourceGenre = picked ? '' : genre;

  const entryOf = (s: any) => config.catalogs?.find((c: any) => c.id === s.catalogId && c.type === s.catalogType);
  const usableSources = sources.filter((s: any) => {
    if (s.catalogId.startsWith('merged.')) {
      logger.warn(`[Merged] Skipping nested merge reference: ${s.catalogId}`);
      return false;
    }
    const entry = entryOf(s);
    if (!entry) {
      logger.warn(`[Merged] Source ${s.catalogId} (${s.catalogType}) no longer exists in config`);
      return false;
    }
    return servesCatalog(config, entry);
  });
  const validSources = picked
    ? usableSources.filter((s: any) => s.catalogId === picked.catalogId && s.catalogType === picked.catalogType)
    : usableSources;
  if (validSources.length === 0) return [];

  const { applyCatalogFilters } = require('../utils/catalogFilters.js');
  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE as string) || 20;
  const stremioSkip = skip ?? (page - 1) * pageSize;
  const hasGenreFilter = !!(sourceGenre && sourceGenre !== 'None' && normalizeGenreKey(sourceGenre));
  const catalogTTL = parseInt(process.env.CATALOG_TTL || String(24 * 60 * 60), 10);

  const owner = accountOwner(config);
  const cursorKey = redis ? `merged-cursor:${owner ? `${userUUID}@${owner}` : userUUID}:${catalogId}:${genre || 'all'}` : null;

  interface MergedCursor {
    served: number;
    perSource: { catalogId: string; catalogType: string; nextPage: number }[];
    seenIds: string[];
    activeSourceIdx?: number;
  }

  let cursor: MergedCursor | null = null;
  let perSourcePage: Map<string, number>;
  let activeSourceIdx = 0;

  if (stremioSkip === 0) {
    if (cursorKey) await redis!.del(cursorKey);
    perSourcePage = new Map(validSources.map((s: any) => [`${s.catalogId}:${s.catalogType}`, 1]));
  } else if (cursorKey) {
    const raw = await redis!.get(cursorKey);
    if (raw) {
      cursor = JSON.parse(raw);
      perSourcePage = new Map(
        cursor!.perSource.map((s) => [`${s.catalogId}:${s.catalogType}`, s.nextPage])
      );
      activeSourceIdx = cursor!.activeSourceIdx ?? 0;
    } else {
      perSourcePage = new Map(validSources.map((s: any) => [`${s.catalogId}:${s.catalogType}`, 1]));
    }
  } else {
    perSourcePage = new Map(validSources.map((s: any) => [`${s.catalogId}:${s.catalogType}`, 1]));
  }

  const seenIds = new Set<string>(cursor?.seenIds || []);

  const fetchSourcePage = async (src: any, srcPage: number): Promise<{ items: any[]; rawLength: number }> => {
    try {
      const effectiveGenre = sourceGenre || await hiddenCatalogGenre(config, userUUID, src.catalogId, src.catalogType) || '';
      const srcConfig = viewerConfigFor(config, owner, src.catalogId);
      const cacheArgs = await buildCatalogCacheArgs(src.catalogId, src.catalogType, srcPage, effectiveGenre, srcConfig);
      const catalogKey = `${src.catalogId}:${src.catalogType}:${stableStringify(cacheArgs)}`;

      const result = await cacheWrapCatalog(userUUID, catalogKey, async () => {
        const page = await getCatalog(
          src.catalogType, language, srcPage, src.catalogId, effectiveGenre, srcConfig, userUUID, includeVideos
        );
        return { ...page, ...pageMarks(page.metas) };
      }, { config: srcConfig });

      const raw = result?.metas || [];
      let items = raw;

      if (hasGenreFilter) {
        items = filterMetasByGenre(items, sourceGenre);
        if (items.length !== raw.length) {
          logger.debug(
            `[Merged] ${src.catalogId}: genre="${sourceGenre}" dropped ${raw.length - items.length}/${raw.length} metas`
          );
        }
      }

      // Each source keeps its own choices, such as hiding what was watched.
      items = await applyCatalogFilters(items, { type: src.catalogType, config, catalogConfig: entryOf(src), cleanId: src.catalogId });

      const artSource = `${src.catalogId}:${src.catalogType}`;
      return { items: items.map((meta: any) => (meta && typeof meta === 'object' ? { ...meta, _artSource: artSource } : meta)), rawLength: raw.length };
    } catch (err: any) {
      logger.warn(`[Merged] Source ${src.catalogId} failed: ${err.message}`);
      return { items: [], rawLength: 0 };
    }
  };

  const collectDeduped = (metas: any[], collected: any[]): { added: number; consumed: number } => {
    let added = 0;
    let consumed = 0;
    for (const meta of metas) {
      if (collected.length >= pageSize) break;
      consumed++;
      const key = mergedDedupKey(meta);
      if (key && seenIds.has(key)) continue;
      if (key) seenIds.add(key);
      collected.push(meta);
      added++;
    }
    return { added, consumed };
  };

  const collectDedupedTagged = (
    tagged: Array<{ meta: any; srcIdx: number }>,
    collected: any[]
  ): { added: number; consumedPerSource: number[] } => {
    let added = 0;
    const consumedPerSource = new Array(validSources.length).fill(0);
    for (const { meta, srcIdx } of tagged) {
      if (collected.length >= pageSize) break;
      const key = mergedDedupKey(meta);
      if (key && seenIds.has(key)) { consumedPerSource[srcIdx]++; continue; }
      if (key) seenIds.add(key);
      collected.push(meta);
      consumedPerSource[srcIdx]++;
      added++;
    }
    return { added, consumedPerSource };
  };

  const markSourcePage = (src: any, resultLength: number): boolean => {
    const key = `${src.catalogId}:${src.catalogType}`;
    const srcPage = perSourcePage.get(key)!;
    if (resultLength === 0) {
      perSourcePage.set(key, -1);
      return true;
    }
    perSourcePage.set(key, srcPage + 1);
    return false;
  };

  const collected: any[] = [];
  const maxAttempts = 15;
  let attempts = 0;

  if (mergeMode === 'sequential') {
    while (collected.length < pageSize && activeSourceIdx < validSources.length && attempts < maxAttempts) {
      attempts++;
      const src = validSources[activeSourceIdx];
      const key = `${src.catalogId}:${src.catalogType}`;
      const srcPage = perSourcePage.get(key)!;

      if (srcPage <= 0) {
        activeSourceIdx++;
        attempts--;
        continue;
      }

      const { items, rawLength } = await fetchSourcePage(src, srcPage);
      const { added, consumed } = collectDeduped(items, collected);
      if (consumed >= items.length) {
        if (rawLength === 0 || (items.length > 0 && added === 0)) {
          markSourcePage(src, 0);
          activeSourceIdx++;
        } else {
          const exhausted = markSourcePage(src, rawLength);
          if (exhausted) activeSourceIdx++;
        }
      }
    }
  } else if (mergeMode === 'alternating') {
    const liveCount = validSources.filter((_: any, i: number) => {
      const k = `${validSources[i].catalogId}:${validSources[i].catalogType}`;
      return perSourcePage.get(k)! > 0;
    }).length;
    let exhaustedCount = validSources.length - liveCount;
    let consecutiveSkips = 0;

    while (collected.length < pageSize && exhaustedCount < validSources.length && attempts < maxAttempts) {
      attempts++;
      const srcIdx = activeSourceIdx % validSources.length;
      const src = validSources[srcIdx];
      const key = `${src.catalogId}:${src.catalogType}`;
      const srcPage = perSourcePage.get(key)!;

      if (srcPage <= 0) {
        activeSourceIdx++;
        consecutiveSkips++;
        if (consecutiveSkips >= validSources.length) break;
        attempts--;
        continue;
      }
      consecutiveSkips = 0;

      const { items, rawLength } = await fetchSourcePage(src, srcPage);
      const { added, consumed } = collectDeduped(items, collected);
      if (consumed >= items.length) {
        if (rawLength === 0 || (items.length > 0 && added === 0)) {
          markSourcePage(src, 0);
          exhaustedCount++;
        } else {
          const exhausted = markSourcePage(src, rawLength);
          if (exhausted) exhaustedCount++;
        }
      }
      activeSourceIdx++;
    }
  } else {
    let exhaustedCount = [...perSourcePage.values()].filter(p => p <= 0).length;

    while (collected.length < pageSize && exhaustedCount < validSources.length && attempts < maxAttempts) {
      attempts++;

      const results = await Promise.all(
        validSources.map(async (src: any) => {
          const key = `${src.catalogId}:${src.catalogType}`;
          const srcPage = perSourcePage.get(key)!;
          if (srcPage <= 0) return { items: [], rawLength: 0 };
          return fetchSourcePage(src, srcPage);
        })
      );

      const tagged = roundRobinInterleaveTagged(results.map(r => r.items));
      const { added, consumedPerSource } = collectDedupedTagged(
        tagged.map(t => ({ meta: t.item, srcIdx: t.srcIdx })),
        collected
      );

      for (let i = 0; i < validSources.length; i++) {
        const key = `${validSources[i].catalogId}:${validSources[i].catalogType}`;
        if (perSourcePage.get(key)! <= 0) continue;
        if (results[i].rawLength === 0) {
          if (markSourcePage(validSources[i], 0)) exhaustedCount++;
        } else if (consumedPerSource[i] >= results[i].items.length) {
          if (markSourcePage(validSources[i], results[i].rawLength)) exhaustedCount++;
        }
      }

      if (added === 0 && results.some(r => r.items.length > 0)) {
        for (let i = 0; i < validSources.length; i++) {
          const key = `${validSources[i].catalogId}:${validSources[i].catalogType}`;
          if (perSourcePage.get(key)! > 0 && results[i].items.length > 0) {
            markSourcePage(validSources[i], 0);
            exhaustedCount++;
          }
        }
        break;
      }
    }
  }

  if (cursorKey) {
    const newCursor: MergedCursor = {
      served: stremioSkip + collected.length,
      perSource: validSources.map((s: any) => ({
        catalogId: s.catalogId,
        catalogType: s.catalogType,
        nextPage: perSourcePage.get(`${s.catalogId}:${s.catalogType}`) || -1,
      })),
      seenIds: [...seenIds],
      activeSourceIdx,
    };
    await redis!.set(cursorKey, JSON.stringify(newCursor), 'EX', catalogTTL);
  }

  logger.success(
    `[Merged] ${catalogId}: ${collected.length} items from ${validSources.length} sources ` +
    `(skip=${stremioSkip}, seen=${seenIds.size}, mode=${mergeMode}` +
    `${hasGenreFilter ? `, genre="${genre}"` : ''})`
  );
  return collected;
}

export { getCatalog };
