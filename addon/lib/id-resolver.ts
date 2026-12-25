// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

const idMapper: any = require('./id-mapper');
const tvdb: any = require('./tvdb');
const tvmaze: any = require('./tvmaze');
const moviedb: any = require("./getTmdb");
const redisIdCache: any = require('./redis-id-cache');
const timingMetrics: any = require('./timing-metrics');
const consola: any = require('consola');
const { httpGet }: any = require('../utils/httpClient');
const { mappings, currentIndexes }: any = require('./id-mappings.js');

const logger: any = consola.withTag('ID-Resolver');

interface AllIds {
  tmdbId: string | null;
  tvdbId: string | null;
  imdbId: string | null;
  tvmazeId: string | null;
  malId?: string | null;
  kitsuId?: string | null;
  anidbId?: string | null;
  anilistId?: string | null;
  [key: string]: string | null | undefined;
}

interface PerformanceStats {
  totalResolutions: number;
  wikiMappingEarlyReturns: number;
  cacheEarlyReturns: number;
  apiCallsRequired: number;
  animeResolutions: number;
}

interface SecondaryTiming {
  operation: string;
  duration: number;
  success: boolean;
  provider: string;
  sourceId: string;
  type: string;
  error?: string;
}

let performanceStats: PerformanceStats = {
  totalResolutions: 0,
  wikiMappingEarlyReturns: 0,
  cacheEarlyReturns: 0,
  apiCallsRequired: 0,
  animeResolutions: 0
};

function _parseStremioId(stremioId: string): AllIds {
  const ids: AllIds = { tmdbId: null, tvdbId: null, imdbId: null, tvmazeId: null, malId: null, kitsuId: null, anidbId: null, anilistId: null };
  if (stremioId.startsWith('tt')) {
    ids.imdbId = stremioId;
    return ids;
  }
  const [prefix, sourceId] = stremioId.split(':');
  const key = `${prefix}Id`;
  if (key in ids) {
    ids[key] = sourceId;
  }
  return ids;
}

function _handleAnimeMapping(allIds: AllIds, type: string): void {
  const providers = ['mal', 'kitsu', 'anidb', 'anilist'];
  const mappingFunctions: Record<string, (id: string) => any> = {
    mal: idMapper.getMappingByMalId,
    kitsu: idMapper.getMappingByKitsuId,
    anidb: idMapper.getMappingByAnidbId,
    anilist: idMapper.getMappingByAnilistId
  };

  for (const provider of providers) {
    const id = allIds[`${provider}Id`];
    if (id) {
      const mapping = mappingFunctions[provider](id) ?? (provider === 'mal' && type === 'movie' ? { type: 'MOVIE', mal_id: Number(id) } : null);
      if (mapping) {
        const film = type === 'movie' || mapping.type === 'MOVIE' ? idMapper.filmIdsFor(mapping) : null;
        allIds.tmdbId = allIds.tmdbId || (film ? film.tmdbId : mapping.themoviedb_id);
        allIds.imdbId = allIds.imdbId || (film ? film.imdbId : mapping.imdb_id);
        allIds.tvdbId = allIds.tvdbId || (film ? null : mapping.tvdb_id);
        allIds.tvmazeId = allIds.tvmazeId || mapping.tvmaze_id;
        allIds.malId = allIds.malId || mapping.mal_id;
        allIds.kitsuId = allIds.kitsuId || mapping.kitsu_id;
        allIds.anidbId = allIds.anidbId || mapping.anidb_id;
        allIds.anilistId = allIds.anilistId || mapping.anilist_id;
      }
    }
  }
}

async function _fetchFromTmdb(tmdbId: string, type: string, config: any): Promise<Record<string, string | null>> {
  if (!tmdbId) return {};
  const startTime = Date.now();
  try {
    logger.debug(`[API Fetch] TMDB External IDs for ${type} ${tmdbId}`);
    const externalIds = type === 'movie'
      ? await moviedb.movieExternalIds(tmdbId, config)
      : await moviedb.tvExternalIds(tmdbId, config);
    const duration = Date.now() - startTime;

    if (!externalIds) {
      timingMetrics.recordTiming('tmdb_external_ids', duration, { type, tmdbId, success: false, notFound: true, method: 'dedicated_endpoint', provider: 'tmdb' });
      timingMetrics.recordTiming(`api_tmdb_${type}`, duration, { operation: 'external_ids', tmdbId, success: false, notFound: true });
      logger.debug(`[API Fetch] TMDB External IDs not found in ${duration}ms for ${type} ${tmdbId}`);
      return {};
    }

    timingMetrics.recordTiming('tmdb_external_ids', duration, {
      type,
      tmdbId,
      success: true,
      method: 'dedicated_endpoint',
      provider: 'tmdb'
    });

    timingMetrics.recordTiming(`api_tmdb_${type}`, duration, {
      operation: 'external_ids',
      tmdbId,
      success: true
    });

    logger.debug(`[API Fetch] TMDB External IDs completed in ${duration}ms for ${type} ${tmdbId}`);

    return {
      imdbId: externalIds.imdb_id || null,
      tvdbId: externalIds.tvdb_id || null,
    };
  } catch (error: any) {
    const duration = Date.now() - startTime;
    timingMetrics.recordTiming('tmdb_external_ids', duration, {
      type,
      tmdbId,
      success: false,
      method: 'dedicated_endpoint',
      provider: 'tmdb',
      error: error.message
    });

    timingMetrics.recordTiming(`api_tmdb_${type}`, duration, {
      operation: 'external_ids',
      tmdbId,
      success: false,
      error: error.message
    });

    logger.warn(`[API Fetch] Failed to fetch from TMDB ${tmdbId}:`, error.message || error || 'Unknown error');
    return {};
  }
}

async function _fetchFromTvdb(tvdbId: string, type: string, config: any): Promise<Record<string, string | null>> {
  if (!tvdbId) return {};
  const startTime = Date.now();
  try {
    logger.debug(`[API Fetch] TVDB Remote IDs for ${type} ${tvdbId}`);
    const details = type === 'movie'
      ? await tvdb.getMovieExtended(tvdbId, config)
      : await tvdb.getSeriesExtended(tvdbId, config);

    const duration = Date.now() - startTime;

    timingMetrics.recordTiming('tvdb_remote_ids', duration, {
      type,
      tvdbId,
      success: true,
      provider: 'tvdb'
    });

    timingMetrics.recordTiming(`api_tvdb_${type}`, duration, {
      operation: 'remote_ids',
      tvdbId,
      success: true
    });

    const findId = (sourceName: string) => details.remoteIds?.find((id: any) => id.sourceName === sourceName)?.id || null;

    return {
      imdbId: findId('IMDB'),
      tmdbId: findId('TheMovieDB.com'),
      tvmazeId: findId('TV Maze'),
    };
  } catch (error: any) {
    const duration = Date.now() - startTime;
    timingMetrics.recordTiming('tvdb_remote_ids', duration, {
      type,
      tvdbId,
      success: false,
      provider: 'tvdb',
      error: error.message
    });

    timingMetrics.recordTiming(`api_tvdb_${type}`, duration, {
      operation: 'remote_ids',
      tvdbId,
      success: false,
      error: error.message
    });

    logger.warn(`[API Fetch] Failed to fetch from TVDB ${tvdbId}:`, error.message || error || 'Unknown error');
    return {};
  }
}

async function _fetchFromTvmaze(tvmazeId: string, config: any): Promise<Record<string, string | null>> {
  if (!tvmazeId) return {};
  const startTime = Date.now();
  try {
    logger.debug(`[API Fetch] TVmaze Externals for ${tvmazeId}`);
    const details = await tvmaze.getShowById(tvmazeId, config);
    const duration = Date.now() - startTime;

    timingMetrics.recordTiming('tvmaze_externals', duration, {
      tvmazeId,
      success: true,
      provider: 'tvmaze'
    });

    timingMetrics.recordTiming('api_tvmaze_series', duration, {
      operation: 'externals',
      tvmazeId,
      success: true
    });

    return {
      imdbId: details.externals?.imdb || null,
      tmdbId: details.externals?.themoviedb || null,
      tvdbId: details.externals?.thetvdb || null,
    };
  } catch (error: any) {
    const duration = Date.now() - startTime;
    timingMetrics.recordTiming('tvmaze_externals', duration, {
      tvmazeId,
      success: false,
      provider: 'tvmaze',
      error: error.message
    });

    timingMetrics.recordTiming('api_tvmaze_series', duration, {
      operation: 'externals',
      tvmazeId,
      success: false,
      error: error.message
    });

    logger.warn(`[API Fetch] Failed to fetch from TVmaze ${tvmazeId}:`, error.message || error || 'Unknown error');
    return {};
  }
}

const CINEMETA_HOSTS = ['cinemeta-live.strem.io', 'v3-cinemeta.strem.io'];

async function getExternalIdsFromImdb(imdbId: string, type: string): Promise<{ tmdbId: string | null; tvdbId: string | null } | undefined> {
  if (!imdbId || imdbId.toString().trim() === '') return undefined;
  let found: { tmdbId: string | null; tvdbId: string | null } | undefined;
  for (const host of CINEMETA_HOSTS) {
    try {
      const { data } = await httpGet(`https://${host}/meta/${type}/${imdbId}.json`);
      const tvdbId = data?.meta?.tvdb_id;
      const tmdbId = data?.meta?.moviedb_id || data?.meta?.themoviedb_id || data?.meta?.tmdb_id;
      found = {
        tmdbId: (tmdbId && tmdbId.toString().trim() !== '') ? tmdbId : null,
        tvdbId: (tvdbId && tvdbId.toString().trim() !== '') ? tvdbId : null,
      };
      if (found.tmdbId || found.tvdbId) return found;
    } catch (error: any) {
      logger.warn(`[Cinemeta] Could not fetch external ids for ${imdbId} from ${host}: ${error.message}`);
    }
  }
  return found;
}


async function cachedTmdbGone(type: string, mapping: any, config: any, resolvedFrom: unknown): Promise<boolean> {
  if (!mapping?.tmdb_id || (type !== 'movie' && type !== 'series')) return false;
  const { envInt } = require('../utils/envNumber');
  const age = Date.now() - Date.parse(mapping.updated_at ?? '');
  if (Number.isFinite(age) && age < envInt('ID_CACHE_RECHECK_DAYS', 7, 1) * 24 * 60 * 60 * 1000) return false;
  try {
    const found = type === 'movie' ? await moviedb.movieInfo({ id: mapping.tmdb_id }, config) : await moviedb.tvInfo({ id: mapping.tmdb_id }, config);
    if (!found) return true;
    await redisIdCache.saveIdMapping(type, mapping.tmdb_id, mapping.tvdb_id, mapping.imdb_id, mapping.tvmaze_id, resolvedFrom);
  } catch (error: any) {
    logger.debug(`Could not recheck TMDB ${mapping.tmdb_id}: ${error?.message || error}`);
  }
  return false;
}

async function resolveAllIds(stremioId: string, type: string, config: any, prefetchedIds: Record<string, any> = {}, targetProviders: string[] = []): Promise<AllIds | null> {
  const startTime = Date.now();
  const resolvedFrom = currentIndexes();
  performanceStats.totalResolutions++;
  logger.debug(`Starting resolution for ${stremioId} (type: ${type})`);
  if (type !== 'movie' && type !== 'series' && type !== 'anime') {
    logger.warn(`Invalid type: ${type}`);
    return null;
  }

  let allIds: AllIds = { ..._parseStremioId(stremioId), ...prefetchedIds };
  const isAnime = type === 'anime' || allIds.malId || allIds.kitsuId || allIds.anidbId || allIds.anilistId;

  if (isAnime) {
    performanceStats.animeResolutions++;
    _handleAnimeMapping(allIds, type);
    const duration = Date.now() - startTime;
    timingMetrics.recordTiming('id_resolution_anime', duration, {
      type,
      stremioId,
      cached: false,
      resolution_type: 'anime_mapping'
    });
    logger.debug(`[Anime] Resolution complete for ${stremioId} (took ${duration}ms)`);
    return allIds;
  }

  // An IMDb id the mappings list only as the other kind most likely names a title of that kind, but the mappings can be
  // wrong: it is still looked up, by TMDB and TVDB as the asked kind, while mappings cached before lookups kept to
  // their kind, and Cinemeta, which can answer with an unrelated title, are passed by.
  let listedAsOtherKind = false;
  if (!isAnime) {
    try {
      let wikiMapping: any = null;
      if (allIds.tmdbId && (type === 'movie' || type === 'series')) {
        wikiMapping = mappings.getByTmdbId(allIds.tmdbId.toString(), type);
      } else if (allIds.tvdbId && (type === 'movie' || type === 'series')) {
        wikiMapping = mappings.getByTvdbId(allIds.tvdbId.toString(), type);
      } else if (allIds.imdbId && (type === 'movie' || type === 'series')) {
        wikiMapping = mappings.getByImdbId(allIds.imdbId, type);
        if (!wikiMapping && mappings.getByImdbId(allIds.imdbId, type === 'movie' ? 'series' : 'movie')) {
          listedAsOtherKind = true;
          logger.debug(`[Wiki] ${allIds.imdbId} is listed only as ${type === 'movie' ? 'a series' : 'a movie'}; looked up as ${type} by TMDB and TVDB alone`);
        }
      } else if (allIds.tvmazeId && type === 'series') {
        wikiMapping = mappings.getSeriesByTvmaze(allIds.tvmazeId.toString());
      }

      if (wikiMapping) {
        if (wikiMapping.imdbId && !allIds.imdbId) allIds.imdbId = wikiMapping.imdbId;
        if (wikiMapping.tvdbId && !allIds.tvdbId) allIds.tvdbId = wikiMapping.tvdbId;
        if (wikiMapping.tmdbId && !allIds.tmdbId) allIds.tmdbId = wikiMapping.tmdbId;
        if (wikiMapping.tvmazeId && !allIds.tvmazeId) allIds.tvmazeId = wikiMapping.tvmazeId;

        logger.debug(`Wiki mapping found for ${stremioId}:`, { imdbId: allIds.imdbId, tvdbId: allIds.tvdbId, tmdbId: allIds.tmdbId, tvmazeId: allIds.tvmazeId });

        if (targetProviders.length > 0) {
          const hasAllTargets = targetProviders.every((provider: string) => {
            switch (provider) {
              case 'imdb': return allIds.imdbId;
              case 'tvdb': return allIds.tvdbId;
              case 'tmdb': return allIds.tmdbId;
              case 'tvmaze': return allIds.tvmazeId;
              default: return false;
            }
          });

          if (hasAllTargets) {
            performanceStats.wikiMappingEarlyReturns++;
            const duration = Date.now() - startTime;
            timingMetrics.recordTiming('id_resolution_wiki', duration, {
              type,
              stremioId,
              cached: false,
              resolution_type: 'wiki_mapping_complete'
            });
            logger.debug(`[Wiki] Mapping provided all target providers for ${stremioId} (took ${duration}ms)`);
            return allIds;
          }
        }
      }
    } catch (error: any) {
      logger.warn(`Wiki mapping lookup failed for ${stremioId}:`, error.message);
    }


    let cachedMapping = listedAsOtherKind ? null : await redisIdCache.getCachedIdMapping(type, allIds.tmdbId, allIds.tvdbId, allIds.imdbId, allIds.tvmazeId);
    if (cachedMapping && !allIds.tmdbId && await cachedTmdbGone(type, cachedMapping, config, resolvedFrom)) {
      await redisIdCache.forgetIdMapping(type, cachedMapping);
      cachedMapping = null;
    }
    if (cachedMapping) {
      logger.debug(` Found cached mapping for ${stremioId}`);
      allIds.tmdbId = allIds.tmdbId || cachedMapping.tmdb_id;
      allIds.tvdbId = allIds.tvdbId || cachedMapping.tvdb_id;
      allIds.imdbId = allIds.imdbId || cachedMapping.imdb_id;
      allIds.tvmazeId = allIds.tvmazeId || cachedMapping.tvmaze_id;

      if (targetProviders.length > 0) {
        const hasAllTargets = targetProviders.every((provider: string) => {
          switch (provider) {
            case 'imdb': return allIds.imdbId;
            case 'tvdb': return allIds.tvdbId;
            case 'tmdb': return allIds.tmdbId;
            case 'tvmaze': return allIds.tvmazeId;
            default: return false;
          }
        });

        if (hasAllTargets) {
          performanceStats.cacheEarlyReturns++;
          const duration = Date.now() - startTime;
          timingMetrics.recordTiming('id_resolution_cache', duration, {
            type,
            stremioId,
            cached: true,
            resolution_type: 'cache_hit'
          });
          logger.debug(`[Cache] Hit provided all target providers for ${stremioId} (took ${duration}ms)`);
          return allIds;
        }
      } else if (!cachedMapping.lost || Date.now() < cachedMapping.retry_at) {
        performanceStats.cacheEarlyReturns++;
        const duration = Date.now() - startTime;
        timingMetrics.recordTiming('id_resolution_cache', duration, {
          type,
          stremioId,
          cached: true,
          resolution_type: 'cache_hit'
        });
        logger.debug(`[Cache] Hit resolution complete for ${stremioId} (took ${duration}ms)`);
        return allIds;
      }
    }
    logger.debug(` No cache hit for ${stremioId}, proceeding to API lookups.`);
  }

  performanceStats.apiCallsRequired++;
  const apiStartTime = Date.now();
  try {
    if (allIds.imdbId && !allIds.tmdbId && !allIds.tvdbId && !listedAsOtherKind) {
      let cinemetaIds = await getExternalIdsFromImdb(allIds.imdbId, type);
      // Cinemeta can answer an IMDb id of the other kind with an unrelated title's ids; TMDB naming another IMDb id for
      // its TMDB id rules out the whole answer, its TVDB id with it.
      if (cinemetaIds?.tmdbId && (type === 'movie' || type === 'series')) {
        const named = (await _fetchFromTmdb(cinemetaIds.tmdbId, type, config)).imdbId;
        if (named && named !== allIds.imdbId) cinemetaIds = undefined;
      }
      if (cinemetaIds) {
        allIds.tmdbId = allIds.tmdbId || cinemetaIds.tmdbId;
        allIds.tvdbId = allIds.tvdbId || cinemetaIds.tvdbId;
      }
    }

    const primaryPromises: Promise<Record<string, string | null>>[] = [];

    const needsImdb = targetProviders.length === 0 || targetProviders.includes('imdb');
    const needsTmdb = targetProviders.length === 0 || targetProviders.includes('tmdb');
    const needsTvdb = targetProviders.length === 0 || targetProviders.includes('tvdb');
    const needsTvmaze = targetProviders.length > 0 && targetProviders.includes('tvmaze');

    if (allIds.tmdbId && ((needsImdb && !allIds.imdbId) || (needsTvdb && !allIds.tvdbId))) {
      logger.debug(`[Primary API] TMDB external IDs - needs: imdb=${needsImdb && !allIds.imdbId}, tvdb=${needsTvdb && !allIds.tvdbId}`);
      primaryPromises.push(_fetchFromTmdb(allIds.tmdbId, type, config));
    }

    if (allIds.tvmazeId && type === 'series' && ((needsImdb && !allIds.imdbId) || (needsTmdb && !allIds.tmdbId) || (needsTvdb && !allIds.tvdbId))) {
      logger.debug(`[Primary API] TVMaze externals - needs: imdb=${needsImdb && !allIds.imdbId}, tmdb=${needsTmdb && !allIds.tmdbId}, tvdb=${needsTvdb && !allIds.tvdbId}`);
      primaryPromises.push(_fetchFromTvmaze(allIds.tvmazeId, config));
    }

    if (allIds.tvdbId && ((needsImdb && !allIds.imdbId) || (needsTmdb && !allIds.tmdbId) || (needsTvmaze && !allIds.tvmazeId))) {
      logger.debug(`[Primary API] TVDB remote IDs - needs: imdb=${needsImdb && !allIds.imdbId}, tmdb=${needsTmdb && !allIds.tmdbId}, tvmaze=${needsTvmaze && !allIds.tvmazeId}`);
      primaryPromises.push(_fetchFromTvdb(allIds.tvdbId, type, config));
    }

    const primaryResults = await Promise.allSettled(primaryPromises);
    for (const result of primaryResults) {
      if (result.status === 'fulfilled' && result.value) {
        const { tmdbId, tvdbId, imdbId, tvmazeId } = result.value;

        allIds.tmdbId = allIds.tmdbId || tmdbId;
        allIds.tvdbId = allIds.tvdbId || tvdbId;
        allIds.imdbId = allIds.imdbId || imdbId;
        allIds.tvmazeId = allIds.tvmazeId || tvmazeId;
      }
    }

    const secondaryPromises: Promise<Record<string, string | null>>[] = [];
    const secondaryTimings: SecondaryTiming[] = [];

    if (!allIds.tmdbId && allIds.imdbId && needsTmdb) {
        const tmdbFindStartTime = Date.now();
        logger.debug(`[Secondary API] TMDB find by IMDB - targetProviders: [${targetProviders.join(', ')}]`);
        secondaryPromises.push(
            moviedb.find({ id: allIds.imdbId, external_source: 'imdb_id' }, config)
                .then((res: any) => {
                    const duration = Date.now() - tmdbFindStartTime;
                    const tmdbId = (type === 'movie' ? res.movie_results?.[0]?.id
                      : type === 'series' ? res.tv_results?.[0]?.id
                      : res.movie_results?.[0]?.id || res.tv_results?.[0]?.id) || null;
                    secondaryTimings.push({
                        operation: 'tmdb_find_by_imdb',
                        duration,
                        success: !!tmdbId,
                        provider: 'tmdb',
                        sourceId: allIds.imdbId!,
                        type
                    });
                    return { tmdbId };
                })
                .catch((error: any) => {
                    const duration = Date.now() - tmdbFindStartTime;
                    secondaryTimings.push({
                        operation: 'tmdb_find_by_imdb',
                        duration,
                        success: false,
                        provider: 'tmdb',
                        sourceId: allIds.imdbId!,
                        type,
                        error: error.message
                    });
                    return { tmdbId: null };
                })
        );
    }

    if (!allIds.tvdbId && allIds.imdbId && needsTvdb) {
        logger.debug(`[Secondary API] Finding TVDB ID for IMDB ID ${allIds.imdbId}`);
        const tvdbFindStartTime = Date.now();
        logger.debug(`[Secondary API] TVDB find by IMDB - targetProviders: [${targetProviders.join(', ')}]`);
        secondaryPromises.push(
            tvdb.findByImdbId(allIds.imdbId, config)
                .then((res: any) => {
                    const duration = Date.now() - tvdbFindStartTime;
                    const tvdbId = tvdb.tvdbIdFromRemoteIdResults(res, type);
                    secondaryTimings.push({
                        operation: 'tvdb_find_by_imdb',
                        duration,
                        success: !!tvdbId,
                        provider: 'tvdb',
                        sourceId: allIds.imdbId!,
                        type
                    });
                    return { tvdbId };
                })
                .catch((error: any) => {
                    const duration = Date.now() - tvdbFindStartTime;
                    secondaryTimings.push({
                        operation: 'tvdb_find_by_imdb',
                        duration,
                        success: false,
                        provider: 'tvdb',
                        sourceId: allIds.imdbId!,
                        type,
                        error: error.message
                    });
                    return { tvdbId: null };
                })
        );
    }

    if (!allIds.tvdbId && allIds.tmdbId && needsTvdb) {
        const tvdbFindTmdbStartTime = Date.now();
        logger.debug(`[Secondary API] TVDB find by TMDB - targetProviders: [${targetProviders.join(', ')}]`);
        secondaryPromises.push(
            tvdb.findByTmdbId(allIds.tmdbId, config)
                .then((res: any) => {
                    const duration = Date.now() - tvdbFindTmdbStartTime;
                    const tvdbId = tvdb.tvdbIdFromRemoteIdResults(res, type);
                    secondaryTimings.push({
                        operation: 'tvdb_find_by_tmdb',
                        duration,
                        success: !!tvdbId,
                        provider: 'tvdb',
                        sourceId: allIds.tmdbId!,
                        type
                    });
                    return { tvdbId };
                })
                .catch((error: any) => {
                    const duration = Date.now() - tvdbFindTmdbStartTime;
                    secondaryTimings.push({
                        operation: 'tvdb_find_by_tmdb',
                        duration,
                        success: false,
                        provider: 'tvdb',
                        sourceId: allIds.tmdbId!,
                        type,
                        error: error.message
                    });
                    return { tvdbId: null };
                })
        );
    }

    const shouldCallTvmaze = targetProviders.length > 0 && targetProviders.includes('tvmaze');
    if (!allIds.tvmazeId && allIds.imdbId && type === 'series' && shouldCallTvmaze) {
        const tvmazeFindStartTime = Date.now();
        logger.debug(`[Secondary API] TVMaze lookup requested - targetProviders: [${targetProviders.join(', ')}]`);
        secondaryPromises.push(
            tvmaze.getShowByImdbId(allIds.imdbId)
                .then((res: any) => {
                    const duration = Date.now() - tvmazeFindStartTime;
                    const tvmazeId = res?.id || null;
                    secondaryTimings.push({
                        operation: 'tvmaze_find_by_imdb',
                        duration,
                        success: !!tvmazeId,
                        provider: 'tvmaze',
                        sourceId: allIds.imdbId!,
                        type
                    });
                    return { tvmazeId };
                })
                .catch((error: any) => {
                    const duration = Date.now() - tvmazeFindStartTime;
                    secondaryTimings.push({
                        operation: 'tvmaze_find_by_imdb',
                        duration,
                        success: false,
                        provider: 'tvmaze',
                        sourceId: allIds.imdbId!,
                        type,
                        error: error.message
                    });
                    return { tvmazeId: null };
                })
        );
    } else if (!allIds.tvmazeId && allIds.tvdbId && type === 'series' && shouldCallTvmaze) {
        const tvmazeFindTvdbStartTime = Date.now();
        logger.debug(`[Secondary API] TVMaze lookup requested - targetProviders: [${targetProviders.join(', ')}]`);
        secondaryPromises.push(
            tvmaze.getShowByTvdbId(allIds.tvdbId)
                .then((res: any) => {
                    const duration = Date.now() - tvmazeFindTvdbStartTime;
                    const tvmazeId = res?.id || null;
                    secondaryTimings.push({
                        operation: 'tvmaze_find_by_tvdb',
                        duration,
                        success: !!tvmazeId,
                        provider: 'tvmaze',
                        sourceId: allIds.tvdbId!,
                        type
                    });
                    return { tvmazeId };
                })
                .catch((error: any) => {
                    const duration = Date.now() - tvmazeFindTvdbStartTime;
                    secondaryTimings.push({
                        operation: 'tvmaze_find_by_tvdb',
                        duration,
                        success: false,
                        provider: 'tvmaze',
                        sourceId: allIds.tvdbId!,
                        type,
                        error: error.message
                    });
                    return { tvmazeId: null };
                })
        );
    }

    if (secondaryPromises.length > 0) {
        logger.debug(`Starting ${secondaryPromises.length} secondary API lookups for ${stremioId}`);
        const secondaryResults = await Promise.allSettled(secondaryPromises);

        for (const timing of secondaryTimings) {
            timingMetrics.recordTiming(`secondary_${timing.operation}`, timing.duration, {
                type: timing.type,
                success: timing.success,
                provider: timing.provider,
                sourceId: timing.sourceId,
                error: timing.error
            });

            timingMetrics.recordTiming(`secondary_${timing.provider}_${timing.type}`, timing.duration, {
                operation: timing.operation,
                success: timing.success,
                sourceId: timing.sourceId,
                error: timing.error
            });

            logger.debug(`Secondary ${timing.operation} completed in ${timing.duration}ms (success: ${timing.success})`);
        }

        for (const result of secondaryResults) {
            if (result.status === 'fulfilled' && result.value) {
                const { tmdbId, tvdbId, imdbId, tvmazeId } = result.value;
                allIds.tmdbId = allIds.tmdbId || tmdbId;
                allIds.tvdbId = allIds.tvdbId || tvdbId;
                allIds.imdbId = allIds.imdbId || imdbId;
                allIds.tvmazeId = allIds.tvmazeId || tvmazeId;
            } else if (result.status === 'rejected') {
                logger.warn(` A secondary API lookup failed: ${result.reason?.message}`);
            }
        }

        logger.debug(`Secondary API lookups completed for ${stremioId}. Found IDs: ${JSON.stringify({ tmdb: allIds.tmdbId, tvdb: allIds.tvdbId, imdb: allIds.imdbId, tvmaze: allIds.tvmazeId })}`);
    }

    if (!isAnime) {
      await redisIdCache.saveIdMapping(
        type,
        allIds.tmdbId,
        allIds.tvdbId,
        allIds.imdbId,
        allIds.tvmazeId,
        resolvedFrom,
        targetProviders.length === 0
      );
    }

  } catch (error: any) {
    logger.error(` API bridging failed for ${stremioId}: ${error.message}`);
  }

  const apiDuration = Date.now() - apiStartTime;
  const totalDuration = Date.now() - startTime;

  timingMetrics.recordTiming('api_lookup', apiDuration, {
    type,
    stremioId,
    cached: false,
    resolution_type: 'api_lookup'
  });

  timingMetrics.recordTiming('id_resolution_total', totalDuration, {
    type,
    stremioId,
    cached: false,
    resolution_type: 'full_resolution'
  });

  logger.debug(` API lookup phase took ${apiDuration}ms for ${stremioId}`);
  const duration = totalDuration;
  logger.debug(`[Resolution] Complete for ${stremioId} (took ${duration}ms)`);
  logger.debug(` Final resolved IDs for ${stremioId} (type: ${type}):`, allIds);
  return allIds;
}

function getPerformanceStats(): any {
  const total = performanceStats.totalResolutions;
  if (total === 0) {
    return {
      totalResolutions: 0,
      wikiMappingEarlyReturns: { count: 0, percentage: 0 },
      cacheEarlyReturns: { count: 0, percentage: 0 },
      apiCallsRequired: { count: 0, percentage: 0 },
      animeResolutions: { count: 0, percentage: 0 },
      earlyReturnRate: 0
    };
  }

  const wikiCount = performanceStats.wikiMappingEarlyReturns;
  const cacheCount = performanceStats.cacheEarlyReturns;
  const apiCount = performanceStats.apiCallsRequired;
  const animeCount = performanceStats.animeResolutions;
  const earlyReturns = wikiCount + cacheCount + animeCount;

  return {
    totalResolutions: total,
    wikiMappingEarlyReturns: {
      count: wikiCount,
      percentage: Math.round((wikiCount / total) * 100)
    },
    cacheEarlyReturns: {
      count: cacheCount,
      percentage: Math.round((cacheCount / total) * 100)
    },
    apiCallsRequired: {
      count: apiCount,
      percentage: Math.round((apiCount / total) * 100)
    },
    animeResolutions: {
      count: animeCount,
      percentage: Math.round((animeCount / total) * 100)
    },
    earlyReturnRate: Math.round((earlyReturns / total) * 100)
  };
}

function resetPerformanceStats(): void {
  performanceStats = {
    totalResolutions: 0,
    wikiMappingEarlyReturns: 0,
    cacheEarlyReturns: 0,
    apiCallsRequired: 0,
    animeResolutions: 0
  };
}

export { resolveAllIds, getPerformanceStats, resetPerformanceStats };
module.exports = {
  resolveAllIds,
  getPerformanceStats,
  resetPerformanceStats
};
