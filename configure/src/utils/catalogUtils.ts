// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
/**
 * Shared Catalog Creation Utilities for Quick Add and Integration components
 * Provides reusable functions for creating catalog configurations from various services
 */

import { CatalogConfig } from '@/contexts/ConfigContext';
import { GenreSelection } from '@/data/genres';
import { originalIdOf } from '@shared/catalogCopy';

const isMdblistFavorites = (id: string): boolean => /^mdblist\.favorites(\.(movies|series|anime))?$/.test(originalIdOf(id));

export function supportsMdblistScoreFilters(catalog: { id?: string } | null | undefined): boolean {
  const id = catalog?.id;
  if (typeof id !== 'string' || !id.startsWith('mdblist.')) return false;
  return id !== 'mdblist.upnext'
    && !id.startsWith('mdblist.discover.')
    && !id.startsWith('mdblist.recommended.')
    && !isMdblistFavorites(id);
}

export function isDuplicableMdblist(catalog: { id: string }): boolean {
  return supportsMdblistScoreFilters(catalog) || isMdblistFavorites(catalog.id);
}

/**
 * Determines the catalog type based on MDBList list metadata
 * @param list - MDBList list object with mediatype, movies, shows, items properties
 * @returns 'movie' | 'series' | 'all' based on list content
 */
export function getMdbListType(list: any): 'movie' | 'series' | 'all' {
  if (list.mediatype) {
    if (list.mediatype === 'movie') return 'movie';
    if (list.mediatype === 'show') return 'series';
  }

  const movies = list.movies ?? (list.items - (list.shows ?? list.items_show ?? 0));
  const shows = list.shows ?? list.items_show ?? 0;

  if (movies > 0 && shows > 0) {
    return 'all';
  }
  if (movies > 0) {
    return 'movie';
  }
  if (shows > 0) {
    return 'series';
  }
  
  if (list.mediatype && typeof list.mediatype === 'string') {
    return list.mediatype === 'movie' ? 'movie' : 'series';
  }
  return 'all';
}

/**
 * Gets the display type override based on catalog type and user preferences
 */
function getDisplayTypeOverride(
  catalogType: 'movie' | 'series' | 'anime' | 'all',
  overrides?: { movie?: string; series?: string }
): string | undefined {
  if (!overrides) return undefined;
  if (catalogType === 'movie' && overrides.movie) return overrides.movie;
  if (catalogType === 'series' && overrides.series) return overrides.series;
  return undefined;
}

// ============================================================================
// MDBList Catalog Creation
// ============================================================================

export interface MDBListCatalogOptions {
  list: any;
  sort?: CatalogConfig['sort'];
  order?: 'asc' | 'desc';
  cacheTTL?: number;
  genreSelection?: GenreSelection;
  displayTypeOverrides?: { movie?: string; series?: string };
  sourceUrl?: string;
  listUrl?: string; // URL to the list on mdblist.com
}

/**
 * Creates an MDBList catalog configuration
 * @param options - Configuration options for the MDBList catalog
 * @returns CatalogConfig object ready to be added to the config
 */
export function createMDBListCatalog(options: MDBListCatalogOptions): CatalogConfig {
  if (isMdblistOfficialList(options.list)) {
    return createMDBListOfficialCatalog({ ...options, variant: getMdbListType(options.list) });
  }

  const {
    list,
    sort = 'default',
    order = 'asc',
    cacheTTL,
    genreSelection = 'standard',
    displayTypeOverrides,
    sourceUrl,
    listUrl,
  } = options;

  const type = getMdbListType(list);
  const displayType = getDisplayTypeOverride(type, displayTypeOverrides);

  // Construct list URL if not provided but we have username/list info
  let finalListUrl = listUrl;
  if (!finalListUrl && list.user_name && list.name) {
    // Construct URL from username and list name/slug
    const username = list.user_name.toLowerCase().replace(/\s+/g, '');
    const listSlug = list.slug || list.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    finalListUrl = `https://mdblist.com/lists/${username}/${listSlug}`;
  }

  return {
    id: `mdblist.${list.id}`,
    type,
    name: list.name,
    enabled: true,
    showInHome: true,
    source: 'mdblist',
    sort,
    order,
    ...(cacheTTL !== undefined && { cacheTTL }),
    genreSelection,
    enableRatingPosters: true,
    ...(displayType && { displayType }),
    ...(sourceUrl && { sourceUrl }),
    metadata: {
      ...(list.items !== undefined && { itemCount: list.items }),
      ...(list.user_name ? { author: list.user_name } : {}),
      ...(finalListUrl && { url: finalListUrl }),
      ...(list.mediatype && { mediatype: list.mediatype }),
    },
  };
}

// ============================================================================
// MDBList Official Lists
// ============================================================================

export type MdblistOfficialVariant = 'all' | 'movie' | 'series';

export const MDBLIST_OFFICIAL_VARIANTS: { variant: MdblistOfficialVariant; label: string }[] = [
  { variant: 'all', label: 'All' },
  { variant: 'movie', label: 'Movies' },
  { variant: 'series', label: 'Series' },
];

/** Official lists share numeric ids with user lists, so they are keyed by slug instead. */
export function isMdblistOfficialList(list: any): boolean {
  return list?.source === 'official' || (list?.user_name === 'official' && Number(list?.user_id) === 0);
}

export function mdblistOfficialCatalogId(slug: string, variant: MdblistOfficialVariant = 'all'): string {
  const suffix = variant === 'movie' ? '.movies' : variant === 'series' ? '.series' : '';
  return `mdblist.official.${slug}${suffix}`;
}

export function mdblistOfficialVariantCount(list: any, variant: MdblistOfficialVariant): number {
  if (variant === 'movie') return Number(list?.movies) || 0;
  if (variant === 'series') return Number(list?.shows) || 0;
  return Number(list?.items) || 0;
}

/** Prefers the per-media name MDBList gives under `?mediatype=`, which the proxy attaches as `names`. */
function mdblistOfficialVariantName(list: any, variant: MdblistOfficialVariant): string {
  const name: string = list.name || list.slug;
  if (variant === 'all') return name;
  const given = list.names?.[variant === 'movie' ? 'movie' : 'show'];
  if (given) return given;
  const media = variant === 'movie' ? 'Movies' : 'Shows';
  return /Movies & Shows/.test(name) ? name.replace('Movies & Shows', media) : `${name} (${variant === 'movie' ? 'Movies' : 'Series'})`;
}

export interface MDBListOfficialCatalogOptions extends Omit<MDBListCatalogOptions, 'sourceUrl' | 'listUrl'> {
  variant?: MdblistOfficialVariant;
}

export function createMDBListOfficialCatalog(options: MDBListOfficialCatalogOptions): CatalogConfig {
  const {
    list,
    variant = 'all',
    sort = 'default',
    order = 'asc',
    cacheTTL,
    genreSelection = 'standard',
    displayTypeOverrides,
  } = options;

  const displayType = getDisplayTypeOverride(variant, displayTypeOverrides);
  const page = variant === 'movie' ? 'movies/' : variant === 'series' ? 'shows/' : '';

  return {
    id: mdblistOfficialCatalogId(list.slug, variant),
    type: variant,
    name: mdblistOfficialVariantName(list, variant),
    enabled: true,
    showInHome: true,
    source: 'mdblist',
    sort,
    order,
    ...(cacheTTL !== undefined && { cacheTTL }),
    genreSelection,
    enableRatingPosters: true,
    ...(displayType && { displayType }),
    metadata: {
      itemCount: mdblistOfficialVariantCount(list, variant),
      author: 'MDBList',
      url: page ? `https://mdblist.com/lists/official/${page}${list.slug}` : 'https://mdblist.com/lists/official',
      ...(variant !== 'all' && { mediatype: variant === 'movie' ? 'movie' : 'show' }),
    },
  };
}

/**
 * Detects a dynamic mixed list: multiple entries, all with `dynamic: true`,
 * spanning both movie and show mediatypes (the API splits them by type).
 */
export function isDynamicMixedList(lists: any[]): boolean {
  if (!Array.isArray(lists) || lists.length < 2) return false;
  if (!lists.every((l) => l?.dynamic === true)) return false;
  const mediatypes = new Set(lists.map((l) => l?.mediatype).filter(Boolean));
  return mediatypes.has('movie') && mediatypes.has('show');
}

export interface MDBListUnifiedDynamicOptions {
  lists: any[];
  username: string;
  listSlug: string;
  cacheTTL?: number;
  genreSelection?: GenreSelection;
  displayTypeOverrides?: { movie?: string; series?: string };
  listUrl?: string;
}

/**
 * Creates a single unified catalog for a dynamic mixed MDBList, fetching
 * items via the by-name endpoint so both movies and shows come back together.
 */
export function createMDBListUnifiedDynamicCatalog(
  options: MDBListUnifiedDynamicOptions
): CatalogConfig {
  const {
    lists,
    username,
    listSlug,
    cacheTTL,
    genreSelection = 'standard',
    displayTypeOverrides,
    listUrl,
  } = options;

  const totalItems = lists.reduce((sum, l) => sum + (l?.items || 0), 0);
  const baseList = lists[0] || {};
  const displayName = baseList.name || listSlug;
  const displayType = getDisplayTypeOverride('all', displayTypeOverrides);

  return {
    id: `mdblist.${username}.${listSlug}`,
    type: 'all',
    name: displayName,
    enabled: true,
    showInHome: true,
    source: 'mdblist',
    sourceUrl: `https://api.mdblist.com/lists/${encodeURIComponent(username)}/${encodeURIComponent(listSlug)}/items`,
    sort: 'default',
    order: 'asc',
    ...(cacheTTL !== undefined && { cacheTTL }),
    genreSelection,
    enableRatingPosters: true,
    ...(displayType && { displayType }),
    metadata: {
      itemCount: totalItems,
      ...(baseList.user_name ? { author: baseList.user_name } : { author: username }),
      ...(listUrl && { url: listUrl }),
      mediatype: 'mixed',
    },
  };
}

// ============================================================================
// Trakt Catalog Creation
// ============================================================================

export interface TraktCatalogOptions {
  list: any;
  username?: string;
  sort?: string;
  sortDirection?: 'asc' | 'desc';
  displayTypeOverrides?: { movie?: string; series?: string };
  catalogType?: 'all' | 'movie' | 'series';
}

/**
 * Creates a Trakt catalog configuration
 * @param options - Configuration options for the Trakt catalog
 * @returns CatalogConfig object ready to be added to the config
 */
export function createTraktCatalog(options: TraktCatalogOptions): CatalogConfig {
  const {
    list,
    username,
    sort = 'default',
    sortDirection = 'asc',
    displayTypeOverrides,
    catalogType = 'all',
  } = options;

  const displayType = getDisplayTypeOverride(catalogType, displayTypeOverrides);
  const numericListId = list?.ids?.trakt;
  const catalogId = numericListId ? `trakt.list.${numericListId}` : `trakt.${username}.${list.ids?.slug || list.slug}`;

  // Construct Trakt list URL - prefer numeric ID format, fallback to username/slug
  let listUrl: string | undefined;
  if (numericListId) {
    // Use numeric ID format: https://trakt.tv/lists/{id}
    listUrl = `https://trakt.tv/lists/${numericListId}`;
  } else {
    // Fallback to username/slug format
    const listUsername = list.user?.username || username;
    const listSlug = list.ids?.slug || list.slug;
    if (listUsername && listSlug) {
      listUrl = `https://trakt.tv/users/${listUsername}/lists/${listSlug}`;
    }
  }

  return {
    id: catalogId,
    type: catalogType,
    name: list.name,
    enabled: true,
    showInHome: true,
    source: 'trakt',
    sort: (sort === 'default' ? (list.sort_by || 'default') : sort) as any,
    sortDirection: sort === 'default' ? (list.sort_how === 'desc' ? 'desc' : 'asc') : sortDirection,
    ...(displayType && { displayType }),
    metadata: {
      itemCount: list.item_count || 0,
      privacy: list.privacy || 'private',
      author: list.user?.username || username || '',
      description: list.description || '',
      ...(listUrl && { url: listUrl }),
    },
  };
}

// ============================================================================
// Letterboxd Catalog Creation
// ============================================================================

export interface LetterboxdCatalogOptions {
  identifier: string;
  title: string;
  itemCount?: number;
  isWatchlist: boolean;
  url: string;
  cacheTTL?: number;
  displayTypeOverrides?: { movie?: string; series?: string };
  /** Entry kinds the list actually holds, from the source's own per-item type. */
  contentType?: 'movie' | 'series' | 'all';
}

/**
 * Creates a Letterboxd catalog configuration
 * @param options - Configuration options for the Letterboxd catalog
 * @returns CatalogConfig object ready to be added to the config
 */
/**
 * The kinds a Letterboxd list holds, from the per-item type the source returns.
 * A list is typed by its contents rather than by the assumption that
 * Letterboxd means films: a mixed one typed as movies has its shows filtered
 * out by anything that asks for a single kind.
 */
export function letterboxdContentType(items: any[]): 'movie' | 'series' | 'all' {
  const entries = Array.isArray(items) ? items : [];
  const hasShows = entries.some((item) => item?.type === 'show');
  const hasMovies = entries.some((item) => item?.type && item.type !== 'show');

  if (hasShows && hasMovies) return 'all';
  return hasShows ? 'series' : 'movie';
}

export function createLetterboxdCatalog(options: LetterboxdCatalogOptions): CatalogConfig {
  const {
    identifier,
    title,
    itemCount = 0,
    isWatchlist,
    url,
    cacheTTL,
    displayTypeOverrides,
    contentType = 'movie',
  } = options;

  // A list holding both kinds has to say so: a catalog typed movie is asked
  // only for films by anything that filters, and its shows become unreachable.
  const displayType = contentType === 'all'
    ? undefined
    : getDisplayTypeOverride(contentType, displayTypeOverrides);

  return {
    id: `letterboxd.${identifier}`,
    type: contentType,
    name: title,
    enabled: true,
    showInHome: true,
    source: 'letterboxd',
    ...(cacheTTL !== undefined && { cacheTTL }),
    enableRatingPosters: true,
    ...(displayType && { displayType }),
    metadata: {
      itemCount,
      isWatchlist,
      identifier,
      url,
    },
  };
}

// ============================================================================
// TheTVDB List Catalog Creation
// ============================================================================

export interface TvdbListPreview {
  id: number;
  name: string;
  overview?: string;
  slug?: string;
  image?: string;
  isOfficial?: boolean;
  url?: string;
  movieCount: number;
  seriesCount: number;
  itemCount: number;
}

export interface TvdbListCatalogOptions {
  list: TvdbListPreview;
  mode?: 'all' | 'split';
  displayTypeOverrides?: { movie?: string; series?: string };
}

/**
 * Creates one or two catalogs for a TheTVDB list. A single-type list always
 * collapses to one catalog, whatever the mode asks for.
 */
export function createTvdbListCatalogs(options: TvdbListCatalogOptions): CatalogConfig[] {
  const { list, mode = 'all', displayTypeOverrides } = options;

  const listId = String(list.id);
  const listUrl = list.url || `https://thetvdb.com/lists/${list.slug || listId}`;
  const baseMetadata = {
    listId,
    listName: list.name,
    ...(list.overview ? { description: list.overview } : {}),
    ...(list.slug ? { slug: list.slug } : {}),
    url: listUrl,
  };

  const build = (
    id: string,
    type: 'movie' | 'series' | 'all',
    name: string,
    itemCount: number
  ): CatalogConfig => ({
    id,
    type,
    name,
    enabled: true,
    showInHome: true,
    source: 'tvdb',
    enableRatingPosters: true,
    ...(getDisplayTypeOverride(type, displayTypeOverrides)
      ? { displayType: getDisplayTypeOverride(type, displayTypeOverrides) }
      : {}),
    metadata: { ...baseMetadata, itemCount },
  });

  const hasMovies = list.movieCount > 0;
  const hasSeries = list.seriesCount > 0;

  if (!hasMovies && !hasSeries) return [];
  if (!hasSeries) {
    return [build(`tvdb.list.${listId}`, 'movie', list.name, list.movieCount)];
  }
  if (!hasMovies) {
    return [build(`tvdb.list.${listId}`, 'series', list.name, list.seriesCount)];
  }
  if (mode === 'split') {
    return [
      build(`tvdb.list.${listId}.movies`, 'movie', `${list.name} (Movies)`, list.movieCount),
      build(`tvdb.list.${listId}.series`, 'series', `${list.name} (Series)`, list.seriesCount),
    ];
  }
  return [build(`tvdb.list.${listId}`, 'all', list.name, list.itemCount)];
}

// ============================================================================
// TMDB Collection Catalog Creation
// ============================================================================

export interface TmdbCollectionPreview {
  id: number;
  name: string;
  overview?: string;
  poster?: string;
  backdrop?: string;
  url?: string;
  itemCount?: number;
}

export interface TmdbCollectionCatalogOptions {
  collection: TmdbCollectionPreview;
  sortDirection?: 'asc' | 'desc';
  hideUnreleased?: boolean;
  cacheTTL?: number;
  displayTypeOverrides?: { movie?: string; series?: string };
}

/** Creates a movie catalog for a TMDB collection. Collections never hold series. */
export function createTmdbCollectionCatalog(options: TmdbCollectionCatalogOptions): CatalogConfig {
  const { collection, sortDirection = 'asc', hideUnreleased = false, cacheTTL, displayTypeOverrides } = options;
  const displayType = getDisplayTypeOverride('movie', displayTypeOverrides);

  return {
    id: `tmdb.collection.${collection.id}`,
    type: 'movie',
    name: collection.name,
    enabled: true,
    showInHome: true,
    source: 'tmdb',
    enableRatingPosters: true,
    ...(cacheTTL ? { cacheTTL } : {}),
    ...(displayType && { displayType }),
    metadata: {
      listId: String(collection.id),
      listName: collection.name,
      ...(collection.overview ? { description: collection.overview } : {}),
      ...(collection.itemCount !== undefined ? { itemCount: collection.itemCount } : {}),
      sortDirection,
      ...(hideUnreleased ? { hideUnreleased: true } : {}),
      url: collection.url || `https://www.themoviedb.org/collection/${collection.id}`,
    },
  };
}

// ============================================================================
// Custom Manifest Catalog Creation
// ============================================================================

export interface CustomManifestCatalogOptions {
  manifest: {
    id: string;
    name: string;
    idPrefixes?: string[];
  };
  catalog: {
    type: string;
    id: string;
    name: string;
    genres?: string[];
    extra?: any[];
  };
  manifestUrl: string;
  cacheTTL?: number;
  displayTypeOverrides?: { movie?: string; series?: string };
}

/**
 * Creates a Custom Manifest catalog configuration
 * @param options - Configuration options for the Custom Manifest catalog
 * @returns CatalogConfig object ready to be added to the config
 */
export function createCustomManifestCatalog(options: CustomManifestCatalogOptions): CatalogConfig {
  const {
    manifest,
    catalog,
    manifestUrl,
    cacheTTL,
    displayTypeOverrides,
  } = options;

  const catalogType = catalog.type as 'movie' | 'series' | 'anime';
  const displayType = getDisplayTypeOverride(catalogType, displayTypeOverrides);
  
  // Generate unique catalog ID
  const manifestId = manifest.id.replace(/[^a-zA-Z0-9]/g, '_');
  const uniqueCatalogId = `custom.${manifestId}.${catalog.type}.${catalog.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
  
  // Construct the full catalog URL with proper encoding
  const encodedCatalogId = encodeURIComponent(catalog.id);
  const catalogUrl = `${manifestUrl.replace('/manifest.json', '')}/catalog/${catalog.type}/${encodedCatalogId}.json`;

  return {
    id: uniqueCatalogId,
    type: catalogType,
    name: catalog.name,
    enabled: true,
    showInHome: true,
    source: 'custom',
    sourceUrl: catalogUrl,
    genres: catalog.genres || [],
    ...(cacheTTL !== undefined && { cacheTTL }),
    enableRatingPosters: true,
    manifestData: {
      ...catalog,
      idPrefixes: manifest.idPrefixes,
    },
    ...(displayType && { displayType }),
  };
}

// ============================================================================
// FlixPatrol (Streaming Top 10) Catalog Creation
// ============================================================================

export interface FlixPatrolVariant {
  id: string;
  label: string;
}

export interface FlixPatrolSections {
  hasMovies: boolean;
  hasShows: boolean;
  hasOverall: boolean;
  movieVariants?: FlixPatrolVariant[];
  seriesVariants?: FlixPatrolVariant[];
  overallVariants?: FlixPatrolVariant[];
}

export interface FlixPatrolCatalogOptions {
  service: { id: string; name: string };
  country: { id: string; name: string; slug: string };
  sections: FlixPatrolSections;
  displayTypeOverrides?: { movie?: string; series?: string };
}

/**
 * Creates FlixPatrol catalog configurations based on available sections.
 * Split services get separate movie + series catalogs; combined services get a single "all" catalog.
 */
export function createFlixPatrolCatalogs(options: FlixPatrolCatalogOptions): CatalogConfig[] {
  const { service, country, sections, displayTypeOverrides } = options;
  const catalogs: CatalogConfig[] = [];

  if (sections.hasMovies || sections.hasShows) {
    if (sections.hasMovies) {
      const displayType = getDisplayTypeOverride('movie', displayTypeOverrides);
      catalogs.push({
        id: `flixpatrol.${service.id}.${country.id}.movie`,
        type: 'movie',
        name: `Top 10 Movies on ${service.name} (${country.name})`,
        enabled: true,
        showInHome: true,
        source: 'flixpatrol' as const,
        enableRatingPosters: true,
        ...(displayType && { displayType }),
        metadata: { countrySlug: country.slug },
      });
    }
    if (sections.hasShows) {
      const displayType = getDisplayTypeOverride('series', displayTypeOverrides);
      catalogs.push({
        id: `flixpatrol.${service.id}.${country.id}.series`,
        type: 'series',
        name: `Top 10 TV Shows on ${service.name} (${country.name})`,
        enabled: true,
        showInHome: true,
        source: 'flixpatrol' as const,
        enableRatingPosters: true,
        ...(displayType && { displayType }),
        metadata: { countrySlug: country.slug },
      });
    }
  } else if (sections.hasOverall) {
    // Default (promoted) overall catalog. English is the bare default, so it is
    // never present in overallVariants — no phantom English row to suppress.
    catalogs.push({
      id: `flixpatrol.${service.id}.${country.id}.all`,
      type: 'all',
      name: `Top 10 on ${service.name} (${country.name})`,
      enabled: true,
      showInHome: true,
      source: 'flixpatrol' as const,
      enableRatingPosters: true,
      metadata: { countrySlug: country.slug },
    });

    for (const variant of sections.overallVariants ?? []) {
      catalogs.push({
        id: `flixpatrol.${service.id}.${country.id}.all.${variant.id}`,
        type: 'all',
        name: `Top 10 on ${service.name} (${country.name}) — ${variant.label}`,
        enabled: true,
        showInHome: true,
        source: 'flixpatrol' as const,
        enableRatingPosters: true,
        metadata: { countrySlug: country.slug },
      });
    }
  }

  return catalogs;
}

export function createPublicMetaDBUpNextCatalog(): CatalogConfig {
  return {
    id: 'publicmetadb.upnext',
    type: 'series',
    name: 'PublicMetaDB Up Next',
    enabled: true,
    showInHome: true,
    source: 'publicmetadb' as const,
    cacheTTL: 900,
    metadata: { useShowPosterForUpNext: false },
  };
}

export function createPublicMetaDBListCatalog(
  list: { id: string; name: string; is_public?: boolean; type?: string },
  mediaType: 'movie' | 'series' | 'all' = 'all'
): CatalogConfig {
  const metadata: CatalogConfig['metadata'] = {};
  if (typeof list.is_public === 'boolean') metadata.isPublic = list.is_public;
  if (list.type) metadata.listType = list.type;

  return {
    id: `publicmetadb.list.${list.id}`,
    type: mediaType,
    name: list.name,
    enabled: true,
    showInHome: true,
    source: 'publicmetadb' as const,
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  };
}

export function createPublicMetaDBPublicListCatalog(
  list: { id: string; name: string },
  link: { username: string; slug: string; url: string },
  mediaType: 'movie' | 'series' | 'all',
  itemCount?: number
): CatalogConfig {
  return {
    id: `publicmetadb.public.${list.id}`,
    type: mediaType,
    name: list.name,
    enabled: true,
    showInHome: true,
    source: 'publicmetadb' as const,
    metadata: {
      isPublic: true,
      author: link.username,
      slug: link.slug,
      url: link.url,
      ...(typeof itemCount === 'number' ? { itemCount } : {}),
    },
  };
}

export async function fetchPublicMetaDBPublicListCatalog(
  apiKey: string,
  link: { username: string; slug: string; url: string }
): Promise<CatalogConfig> {
  const params = new URLSearchParams({ apikey: apiKey, perPage: '500' });
  const response = await fetch(`/api/publicmetadb/lists/u/${encodeURIComponent(link.username)}/${encodeURIComponent(link.slug)}/items?${params.toString()}`);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.list?.id) {
    throw new Error(data?.error || 'Failed to fetch the list from PublicMetaDB');
  }
  const items: any[] = Array.isArray(data.items) ? data.items : [];
  const hasMovies = items.some((i) => i?.media_type === 'movie');
  const hasShows = items.some((i) => i?.media_type === 'tv');
  const mediaType = hasMovies && !hasShows ? 'movie' : hasShows && !hasMovies ? 'series' : 'all';
  const total = typeof data.total === 'number' ? data.total : items.length;
  return createPublicMetaDBPublicListCatalog(data.list, link, mediaType, total);
}

export function isPublicMetaDBListAdded(catalogs: CatalogConfig[], listId: string): boolean {
  return catalogs.some((c) => c.id === `publicmetadb.public.${listId}` || c.id === `publicmetadb.list.${listId}`);
}

export function createPublicMetaDBPickCatalog(pick: { id: string; name: string; filters?: { media_types?: string[] } }): CatalogConfig {
  let type: 'movie' | 'series' | 'all' = 'all';
  const mediaTypes = pick.filters?.media_types;
  if (mediaTypes?.length === 1) {
    if (mediaTypes[0] === 'movie') type = 'movie';
    else if (mediaTypes[0] === 'tv') type = 'series';
  }

  return {
    id: `publicmetadb.pick.${pick.id}`,
    type,
    name: pick.name,
    enabled: true,
    showInHome: true,
    source: 'publicmetadb' as const,
  };
}
