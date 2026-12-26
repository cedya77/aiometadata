// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { createHash } from 'crypto';
import { allowsUnrated, hasAgeRatingCap, passesAgeRating } from './ageRating';
import { trackerConfig } from '../lib/accounts';
import { getDiscoverParams } from '../lib/discoverCatalogSignature';
import { keywordMatcher, type KeywordMatcher } from './keywordPatterns';
const logger = consola.withTag('CatalogFilters');

function isHideWatchedExcluded(cleanId: string): boolean {
  return ['search', 'people_search', 'gemini.search'].includes(cleanId)
    || cleanId.includes('watchlist')
    || cleanId.includes('favorites')
    || cleanId.includes('up_next')
    || cleanId.includes('upnext')
    || cleanId.includes('completed')
    || /^anilist\.Completed( |$)/.test(cleanId)
    || cleanId.includes('history');
}

const UNRELEASED_STATUSES = new Set([
  'not yet aired', 'upcoming', 'not_yet_released', 'planned', 'unreleased', 'tba',
]);

/** Lists only titles still to come, so the global "hide unreleased" settings would empty it. */
function listsOnlyUpcoming(cleanId: string, catalogConfig: any): boolean {
  if (cleanId === 'mal.upcoming') return true;
  const params = getDiscoverParams(catalogConfig);
  return params?.season === 'NEXT' || params?.status === 'NOT_YET_RELEASED' || params?.status === 'upcoming';
}

function hidesUnreleased(setting: 'hideUnreleasedDigital' | 'hideUnreleasedShows', { config, catalogConfig, cleanId }: Omit<CatalogFilterOptions, 'type'>): boolean {
  if (['search', 'people_search', 'gemini.search'].includes(cleanId)) return !!config[`${setting}Search`];
  const own = catalogConfig?.metadata?.[setting];
  return own !== undefined ? !!own : !!config[setting] && !listsOnlyUpcoming(cleanId, catalogConfig);
}

/** A show that has not aired, by its status or a first air date still ahead. */
function isUnreleasedShow(meta: any, now: Date = new Date()): boolean {
  if (UNRELEASED_STATUSES.has(String(meta?.status || '').toLowerCase())) return true;
  if (!meta?.released) return false;
  return !(new Date(meta.released) <= now);
}

function applyAgeRatingFilter(metas: any[], type: string, config: any): any[] {
  if (!hasAgeRatingCap(config)) {
    return metas;
  }

  const allowUnrated = allowsUnrated(config);
  const before = metas.length;
  const filtered = metas.filter(meta => {
    const cert = meta.app_extras?.certification || meta.certification || null;
    return passesAgeRating(cert, meta.type || type, config.ageRating, allowUnrated);
  });

  if (before !== filtered.length) {
    logger.info(`[AgeRating] Filtered out ${before - filtered.length} items (max: ${config.ageRating})`);
  }
  return filtered;
}

interface CatalogFilterOptions {
  type: string;
  config: any;
  catalogConfig: any;
  cleanId: string;
}

const WATCHED_FILTERS: [string, string][] = [
  ['traktTokenId', 'hideWatchedTrakt'],
  ['anilistTokenId', 'hideWatchedAnilist'],
  ['mdblist', 'hideWatchedMdblist'],
  ['simklTokenId', 'hideWatchedSimkl'],
];

function watchedConfig(config: any): any {
  const own = trackerConfig(config);
  return config?.jellyfinAccounts ? { ...own, apiKeys: { ...own.apiKeys, traktTokenId: undefined } } : own;
}

function catalogFiltersActive({ config, catalogConfig, cleanId }: Omit<CatalogFilterOptions, 'type'>): boolean {
  if (hasAgeRatingCap(config)) return true;

  if (hidesUnreleased('hideUnreleasedDigital', { config, catalogConfig, cleanId })) return true;
  if (hidesUnreleased('hideUnreleasedShows', { config, catalogConfig, cleanId })) return true;

  if (!isHideWatchedExcluded(cleanId)) {
    const tracked = watchedConfig(config);
    for (const [credential, flag] of WATCHED_FILTERS) {
      if (!tracked.apiKeys?.[credential]) continue;
      const catalogHide = catalogConfig?.metadata?.[flag];
      if (catalogHide !== undefined ? catalogHide : !!config[flag]) return true;
    }
  }

  return Boolean(config.exclusionKeywords || config.regexExclusionFilter || config.exclusionGenres || excludedTmdbKeywords(config).size || includedGenres(config).size);
}

/** Tells apart the filter sets one configuration's installs and people page through; empty when nothing filters by content. */
function contentFilterPrint(config: any): string {
  const parts = [config?.exclusionKeywords, config?.regexExclusionFilter, config?.exclusionGenres, config?.exclusionTmdbKeywords, config?.inclusionGenres, config?.ageRating, config?.allowUnratedContent];
  if (!parts.some((part) => (Array.isArray(part) ? part.length : part !== undefined && part !== null && part !== ''))) return '';
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 12);
}

function includedGenres(config: any): Set<string> {
  const list = Array.isArray(config?.inclusionGenres) ? config.inclusionGenres : [];
  return new Set(list.map((genre: unknown) => String(genre).trim().toLowerCase()).filter(Boolean));
}

function excludedTmdbKeywords(config: any): KeywordMatcher {
  return keywordMatcher(Array.isArray(config?.exclusionTmdbKeywords) ? config.exclusionTmdbKeywords : []);
}

async function attachTmdbKeywords(metas: any[], config: any): Promise<void> {
  const { titleKeywordNames } = require('../lib/getTmdb');
  await Promise.all(metas.map(async (meta: any) => {
    if (!meta || meta.keywords !== undefined) return;
    const tmdbId = meta._tmdbId || (typeof meta.id === 'string' && meta.id.startsWith('tmdb:') ? meta.id.slice(5) : null);
    if (!tmdbId) return;
    meta.keywords = (await titleKeywordNames(tmdbId, meta.type === 'movie' ? 'movie' : 'series', config)) ?? [];
  }));
}

function withUnreleased(config: any): any {
  const shown = { hideUnreleasedDigital: false, hideUnreleasedShows: false };
  return {
    ...config,
    ...shown,
    catalogs: config.catalogs?.map((c: any) =>
      c?.metadata?.hideUnreleasedDigital || c?.metadata?.hideUnreleasedShows ? { ...c, metadata: { ...c.metadata, ...shown } } : c
    ),
  };
}

async function applyCatalogFilters(metas: any[], { type, config, catalogConfig, cleanId }: CatalogFilterOptions): Promise<any[]> {
  if (!Array.isArray(metas) || metas.length === 0) return metas;

  const isSearch = ['search', 'people_search', 'gemini.search'].includes(cleanId);

  metas = applyAgeRatingFilter(metas, type, config);
  const hideWatchedExcluded = isHideWatchedExcluded(cleanId);
  // A Jellyfin user with accounts of their own hides what they watched, not what you did.
  const tracked = watchedConfig(config);

  if (hidesUnreleased('hideUnreleasedDigital', { config, catalogConfig, cleanId })) {
    const { isReleasedDigitally } = require('./parseProps');
    const before = metas.length;
    metas = metas.filter(meta => meta.type !== 'movie' || isReleasedDigitally(meta));
    if (before !== metas.length) {
      logger.debug(`Digital release filter: removed ${before - metas.length} unreleased movies`);
    }
  }

  if (hidesUnreleased('hideUnreleasedShows', { config, catalogConfig, cleanId })) {
    const now = new Date();
    const before = metas.length;
    metas = metas.filter(meta => meta.type !== 'series' || !isUnreleasedShow(meta, now));
    if (before !== metas.length) {
      logger.debug(`Unreleased shows filter: removed ${before - metas.length} unreleased series`);
    }
  }

  if (metas.length > 0 && tracked.apiKeys?.traktTokenId) {
    const globalHide = !!config.hideWatchedTrakt;
    const catalogHide = catalogConfig?.metadata?.hideWatchedTrakt;
    const shouldHide = catalogHide !== undefined ? catalogHide : globalHide;
    if (shouldHide && !hideWatchedExcluded) {
      try {
        const { getTraktWatchedIds } = require('./traktUtils');
        const watchedIds = await getTraktWatchedIds(tracked);
        if (watchedIds) {
          const actualType = catalogConfig?.type || type;
          const before = metas.length;
          metas = metas.filter(meta => {
            const metaId = meta.id || '';
            const isMovie = (meta.type || actualType) === 'movie';
            const idSet = isMovie ? watchedIds.movieImdbIds : watchedIds.showImdbIds;
            if (metaId.startsWith('tt') && idSet.has(metaId)) return false;
            if (meta.imdb_id && idSet.has(meta.imdb_id)) return false;
            return true;
          });
          if (before !== metas.length) {
            logger.debug(`Hide Trakt watched: removed ${before - metas.length} items`);
          }
        }
      } catch (err: any) {
        logger.warn(`Hide Trakt watched filter error: ${err.message}`);
      }
    }
  }

  if (metas.length > 0 && tracked.apiKeys?.anilistTokenId) {
    const globalHide = !!config.hideWatchedAnilist;
    const catalogHide = catalogConfig?.metadata?.hideWatchedAnilist;
    const shouldHide = catalogHide !== undefined ? catalogHide : globalHide;
    if (shouldHide && !hideWatchedExcluded) {
      try {
        const { getAnilistWatchedIds } = require('./anilistUtils');
        const idMapper = require('../lib/id-mapper');
        const watchedIds = await getAnilistWatchedIds(tracked);
        if (watchedIds) {
          const before = metas.length;
          metas = metas.filter(meta => {
            const metaId = meta.id || '';
            let anilistId: number | null = null;
            let malId: number | null = null;
            if (metaId.startsWith('anilist:')) {
              anilistId = parseInt(metaId.split(':')[1], 10);
            } else if (metaId.startsWith('mal:')) {
              malId = parseInt(metaId.split(':')[1], 10);
            } else if (metaId.startsWith('kitsu:')) {
              const mapping = idMapper.getMappingByKitsuId(parseInt(metaId.split(':')[1], 10));
              if (mapping) {
                anilistId = mapping.anilist_id;
                malId = mapping.mal_id;
              }
            } else if (metaId.startsWith('anidb:')) {
              const mapping = idMapper.getMappingByAnidbId(parseInt(metaId.split(':')[1], 10));
              if (mapping) {
                anilistId = mapping.anilist_id;
                malId = mapping.mal_id;
              }
            }
            if (anilistId && watchedIds.anilistIds.has(anilistId)) return false;
            if (malId && watchedIds.malIds.has(malId)) return false;
            return true;
          });
          if (before !== metas.length) {
            logger.debug(`Hide AniList watched: removed ${before - metas.length} items`);
          }
        }
      } catch (err: any) {
        logger.warn(`Hide AniList watched filter error: ${err.message}`);
      }
    }
  }

  if (metas.length > 0 && tracked.apiKeys?.mdblist) {
    const globalHide = !!config.hideWatchedMdblist;
    const catalogHide = catalogConfig?.metadata?.hideWatchedMdblist;
    const shouldHide = catalogHide !== undefined ? catalogHide : globalHide;
    if (shouldHide && !hideWatchedExcluded) {
      try {
        const { getMdblistWatchedIds } = require('./mdblistUtils');
        const watchedIds = await getMdblistWatchedIds(tracked);
        if (watchedIds) {
          const actualType = catalogConfig?.type || type;
          const before = metas.length;
          metas = metas.filter(meta => {
            const metaId = meta.id || '';
            const isMovie = (meta.type || actualType) === 'movie';
            const idSet = isMovie ? watchedIds.movieImdbIds : watchedIds.showImdbIds;
            if (metaId.startsWith('tt') && idSet.has(metaId)) return false;
            if (meta.imdb_id && idSet.has(meta.imdb_id)) return false;
            return true;
          });
          if (before !== metas.length) {
            logger.debug(`Hide MDBList watched: removed ${before - metas.length} items`);
          }
        }
      } catch (err: any) {
        logger.warn(`Hide MDBList watched filter error: ${err.message}`);
      }
    }
  }

  if (metas.length > 0 && tracked.apiKeys?.simklTokenId) {
    const globalHide = !!config.hideWatchedSimkl;
    const catalogHide = catalogConfig?.metadata?.hideWatchedSimkl;
    const shouldHide = catalogHide !== undefined ? catalogHide : globalHide;
    if (shouldHide && !hideWatchedExcluded) {
      try {
        const { getSimklWatchedIds } = require('./simklUtils');
        const idMapper = require('../lib/id-mapper');
        const watchedIds = await getSimklWatchedIds(tracked);
        if (watchedIds) {
          const actualType = catalogConfig?.type || type;
          const before = metas.length;
          metas = metas.filter(meta => {
            const metaId = meta.id || '';
            const isMovie = (meta.type || actualType) === 'movie';
            const idSet = isMovie ? watchedIds.movieImdbIds : watchedIds.showImdbIds;
            if (metaId.startsWith('tt') && idSet.has(metaId)) return false;
            if (meta.imdb_id && idSet.has(meta.imdb_id)) return false;

            let anilistId: number | null = null;
            let malId: number | null = null;
            if (metaId.startsWith('anilist:')) {
              anilistId = parseInt(metaId.split(':')[1], 10);
            } else if (metaId.startsWith('mal:')) {
              malId = parseInt(metaId.split(':')[1], 10);
            } else if (metaId.startsWith('kitsu:')) {
              const mapping = idMapper.getMappingByKitsuId(parseInt(metaId.split(':')[1], 10));
              if (mapping) {
                anilistId = mapping.anilist_id;
                malId = mapping.mal_id;
              }
            } else if (metaId.startsWith('anidb:')) {
              const mapping = idMapper.getMappingByAnidbId(parseInt(metaId.split(':')[1], 10));
              if (mapping) {
                anilistId = mapping.anilist_id;
                malId = mapping.mal_id;
              }
            }
            if (malId && watchedIds.malIds.has(malId)) return false;
            if (anilistId && watchedIds.anilistIds.has(anilistId)) return false;
            return true;
          });
          if (before !== metas.length) {
            logger.debug(`Hide Simkl watched: removed ${before - metas.length} items`);
          }
        }
      } catch (err: any) {
        logger.warn(`Hide Simkl watched filter error: ${err.message}`);
      }
    }
  }

  const blockedKeywords = excludedTmdbKeywords(config);
  if (blockedKeywords.size) {
    if (isSearch) await attachTmdbKeywords(metas, config);
    const before = metas.length;
    metas = metas.filter((meta: any) =>
      !(Array.isArray(meta?.keywords) && meta.keywords.some((keyword: unknown) => blockedKeywords.matches(keyword)))
    );
    if (before !== metas.length) {
      logger.debug(`TMDB keyword filter: removed ${before - metas.length} items`);
    }
  }

  if (config.exclusionKeywords || config.regexExclusionFilter || config.exclusionGenres) {
    const { filterMetasByRegex } = require('./regexFilter');
    const before = metas.length;
    metas = filterMetasByRegex(metas, config.exclusionKeywords || '', config.regexExclusionFilter || '', config.exclusionGenres || '');
    if (before !== metas.length) {
      logger.debug(`Content exclusion filter: removed ${before - metas.length} items`);
    }
  }

  const keptGenres = includedGenres(config);
  if (keptGenres.size) {
    const before = metas.length;
    metas = metas.filter((meta: any) =>
      Array.isArray(meta?.genres) && meta.genres.some((genre: unknown) => keptGenres.has(String(genre).trim().toLowerCase()))
    );
    if (before !== metas.length) {
      logger.debug(`Genre inclusion filter: removed ${before - metas.length} items`);
    }
  }

  return metas;
}

module.exports = { applyCatalogFilters, catalogFiltersActive, contentFilterPrint, isUnreleasedShow, withUnreleased };
