// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
// Core type definitions for the AIOMetadata backend

import type { LiveTvPick } from '../lib/jellyfin/livetv/pick';

export interface UserConfig {
  language?: string;
  /** Install URL of a stream addon the Jellyfin server delegates playback to. */
  jellyfinStreamUrl?: string;
  jellyfinLatestRows?: boolean;
  jellyfinMarkUnaired?: boolean;
  /** SyncPlay lists the release another member is playing first. On when unset. */
  jellyfinMatchReleases?: boolean;
  jellyfinUpcomingMode?: 'airing';
  /** Films in Upcoming and the calendar are dated by their first home release. Release date when unset. */
  jellyfinFilmDates?: 'home';
  /** Popular films coming out that calendars list, watchlisted or not. None when unset. */
  jellyfinPopularReleases?: 'digital' | 'cinema' | 'both';
  /** Art Continue Watching and Next Up show for every item. Each app's own choice when unset. */
  jellyfinContinueWatchingArt?: 'app' | 'thumbnail' | 'landscape' | 'background' | 'poster';
  /** Where theme songs apps play on a title's page come from. None when unset. */
  jellyfinThemeSongs?: 'animethemes';
  /** Address of a JSON file of theme songs, for what the source above has none for. */
  jellyfinThemeSongsIndex?: string;
  /** Clips apps play before a film, picked for the version about to play. */
  jellyfinIntros?: import('../lib/collectionBuilder/introFormats').IntroClip[];
  /** Where a title's similar titles come from. TMDB when unset. */
  jellyfinSimilarSource?: 'simkl';
  /** Playback is reported by the client, so the subtitle trigger is not used. */
  playbackReporting?: boolean;
  /** Jellyfin plays reach the trackers under playback reporting. On when unset. */
  jellyfinScrobbling?: boolean;
  /** Stremio player and library events are received under playback reporting. */
  stremioScrobbling?: boolean;
  stremioLibraryWatchlist?: boolean;
  /** When the Stremio switch was last turned on, to tell whether the installed manifest predates it. */
  stremioScrobblingSince?: number;
  /** Plays sent by the user's own Plex, Jellyfin or Emby server to its webhook link. */
  mediaServerScrobbling?: boolean;
  /** The secret part of that link. */
  mediaServerWebhookKey?: string;
  /** Password a Jellyfin client signs in with, for accounts that have no configuration password. */
  jellyfinAppPassword?: string;
  /** Tracker the Jellyfin resume shelf reads from. `auto` picks a capable one. */
  jellyfinResumeSource?: 'auto' | 'off' | 'mdblist' | 'trakt' | 'simkl' | 'publicmetadb' | 'anilist' | 'mal';
  /** Name and picture of the main Jellyfin user, the configuration itself. */
  jellyfinUserName?: string;
  jellyfinUserAvatar?: string;
  /** The main user's PIN: 4 to 12 digits as typed, or the hash the server saved it as. */
  jellyfinUserPin?: string;
  jellyfinUserTags?: string[];
  /** The Live TV groups picked for the main user. */
  jellyfinUserLiveTv?: LiveTvPick;
  jellyfinUserHiddenTags?: string[];
  jellyfinUserHandoffNames?: string[];
  jellyfinSkipSource?: 'auto' | 'off' | 'publicmetadb' | 'aniskip' | 'introdb' | Array<'publicmetadb' | 'aniskip' | 'introdb'>;
  /** A play stopped in the end credits counts as watched. */
  jellyfinCreditsWatched?: boolean;
  jellyfinWatchlistServices?: string[];
  jellyfinUsers?: Array<{ id: string; name: string; avatar?: string; tags: string[]; hiddenTags?: string[]; trackers?: boolean; trackerSource?: string; skipSource?: string | string[]; creditsWatched?: boolean; watchlistServices?: string[]; handoffNames?: string[]; accounts?: any; streamUrl?: string; continueWatchingArt?: string; pin?: string; liveTv?: LiveTvPick }>;
  /** Serve the collection layout's images through this instance's image cache. */
  collectionImagesViaCache?: boolean;
  providers?: {
    movie?: string;
    series?: string;
    anime?: string;
  };
  artProviders?: {
    movie?: string;
    series?: string;
    anime?: string;
  };
  apiKeys?: {
    tmdb?: string;
    tvdb?: string;
    fanart?: string;
    rpdb?: string;
    topPoster?: string;
    mdblist?: string;
    gemini?: string;
    imdb?: string;
    traktTokenId?: string;
    /** Simkl OAuth token ID stored in oauth_tokens table */
    simklTokenId?: string;
    /** AniList OAuth token ID stored in oauth_tokens table */
    anilistTokenId?: string;
    /** MyAnimeList OAuth token ID stored in oauth_tokens table */
    malTokenId?: string;
    /** MovieLens credential ID stored in oauth_tokens table (provider 'movielens') */
    movieLensCredId?: string;
    publicmetadb?: string;
    /** A key for a web search engine's hosted API, under the engine's id (utils/webSearch/engines.ts). */
    [engine: string]: string | undefined;
  };
  mdblistWatchTracking?: boolean;
  traktWatchTracking?: boolean;
  simklWatchTracking?: boolean;
  /** Minutes between Simkl activity checks on a V2 connection; unset follows SIMKL_ACTIVITIES_TTL */
  simklSyncInterval?: number;
  /** Enable/disable AniList watch tracking */
  anilistWatchTracking?: boolean;
  /** Enable/disable MyAnimeList watch tracking */
  malWatchTracking?: boolean;
  publicmetadbWatchTracking?: boolean;
  /** Optional per-service media filters. Missing flags preserve legacy behavior and are treated as enabled. */
  watchTracking?: Partial<Record<
    'trakt' | 'simkl' | 'anilist' | 'mal' | 'mdblist' | 'publicmetadb',
    { movie?: boolean; series?: boolean }
  >>;
  /** Poster rating provider: 'rpdb' for RatingPosterDB, 'top' for Top Poster API, or 'custom' for custom URL patterns */
  criticRatings?: boolean;
  posterRatingProvider?: 'rpdb' | 'top' | 'custom';
  catalogs?: Catalog[];
  streaming?: StreamingConfig[];
  mal?: {
    enabled?: boolean;
    [key: string]: any;
  };
  sfw?: boolean;
  includeAdult?: boolean;
  ageRating?: string;
  allowUnratedContent?: boolean;
  hideUnreleasedDigital?: boolean;
  hideUnreleasedDigitalSearch?: boolean;
  hideUnreleasedShows?: boolean;
  hideUnreleasedShowsSearch?: boolean;
  hideWatchedTrakt?: boolean;
  hideWatchedAnilist?: boolean;
  hideWatchedMdblist?: boolean;
  hideWatchedSimkl?: boolean;
  exclusionKeywords?: string;
  regexExclusionFilter?: string;
  exclusionGenres?: string;
  /** Set from the tags an install or Jellyfin user names: only titles with one of these genres show. */
  inclusionGenres?: string[];
  exclusionTmdbKeywords?: string[];
  tvdbSeasonType?: string;
  animeEpisodeDates?: 'provider' | 'earliest' | 'dub';
  tvdbEpisodeOrders?: Record<string, string>;
  tvdbNormalizeYearSeasons?: boolean;
  tvdbShowSeasonNumbering?: Record<string, 'years' | 'sequential'>;
  /** Where trailers come from: the metadata provider ('default', also when absent) or a trailer addon */
  trailerProvider?: 'default' | 'addon';
  /** Manifest URL of the trailer addon; its own options travel in the URL */
  trailerAddonUrl?: string;
  castCount?: number;
  blurThumbs?: boolean;
  displayAgeRating?: boolean;
  contentRatingCountry?: string;
  configVersion?: number;
  userUUID?: string;
  sessionId?: string;
  timezone?: string;
  [key: string]: any;
}

export interface Catalog {
  id: string;
  type: string;
  name: string;
  enabled: boolean;
  showInHome: boolean;
  source?: string;
  randomizePerPage?: boolean;
  [key: string]: any;
}

export interface StreamingConfig {
  provider: string;
  region: string;
  enabled: boolean;
  [key: string]: any;
}

export interface MetaData {
  id: string;
  type: string;
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  genres?: string[];
  cast?: any[];
  director?: string[];
  imdbRating?: string;
  [key: string]: any;
}

export interface CatalogResponse {
  metas: MetaData[];
  hasMore?: boolean;
  [key: string]: any;
}

export interface SearchResponse {
  metas: MetaData[];
  hasMore?: boolean;
  [key: string]: any;
}

export interface CacheOptions {
  enableErrorCaching?: boolean;
  maxRetries?: number;
  [key: string]: any;
}

export interface DatabaseUser {
  uuid: string;
  config: UserConfig;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

export interface IdMapping {
  tmdbId?: string;
  tvdbId?: string;
  imdbId?: string;
  malId?: string;
  anilistId?: string;
  kitsuId?: string;
  anidbId?: string;
  tvmazeId?: string;
  [key: string]: any;
}

export interface AnimeData {
  malId?: string;
  anilistId?: string;
  kitsuId?: string;
  anidbId?: string;
  title?: string;
  type?: string;
  episodes?: number;
  status?: string;
  [key: string]: any;
}

// AniList Watch Tracking Types

/** AniList media list status types */
export type AniListMediaListStatus = 'CURRENT' | 'COMPLETED' | 'PAUSED' | 'DROPPED' | 'PLANNING' | 'REPEATING';

/** AniList media list entry representing user's relationship with an anime */
export interface AniListMediaEntry {
  /** Media list entry ID */
  id: number;
  /** Current watch status */
  status: AniListMediaListStatus;
  /** Number of episodes watched */
  progress: number;
  /** User's score for the media */
  score: number;
}

/** AniList media information */
export interface AniListMedia {
  /** AniList media ID */
  id: number;
  /** MyAnimeList ID */
  idMal: number;
  /** Total episode count (null if unknown) */
  episodes: number | null;
  /** User's list entry (null if not on list) */
  mediaListEntry: AniListMediaEntry | null;
}

/** AniList tracker configuration */
export interface AniListTrackerConfig {
  /** OAuth access token */
  accessToken: string;
  /** OAuth refresh token */
  refreshToken: string;
  /** Token expiration timestamp in milliseconds */
  expiresAt: number;
  /** User's UUID */
  userUUID: string;
}

/** AniList GraphQL query response for media status */
export interface AniListMediaQueryResponse {
  data: {
    Media: {
      id: number;
      idMal: number;
      episodes: number | null;
      mediaListEntry: {
        id: number;
        status: AniListMediaListStatus;
        progress: number;
        score: number;
      } | null;
    };
  };
}

/** AniList GraphQL mutation response for progress update */
export interface AniListSaveMediaListEntryResponse {
  data: {
    SaveMediaListEntry: {
      id: number;
      progress: number;
      status: AniListMediaListStatus;
    };
  };
}

export interface RequestContext {
  userUUID?: string;
  userConfig?: UserConfig;
  [key: string]: any;
}

// Express request extension
export interface AuthenticatedRequest extends Express.Request {
  userConfig?: UserConfig;
  userUUID?: string;
  params: any;
  route?: any;
  headers: any;
}

// Environment variables
export interface EnvironmentConfig {
  PORT?: string;
  TMDB_API_KEY?: string;
  TMDB_API?: string;
  TVDB_API_KEY?: string;
  FANART_API_KEY?: string;
  RPDB_API_KEY?: string;
  MDBLIST_API_KEY?: string;
  GEMINI_API_KEY?: string;
  DATABASE_URI?: string;
  REDIS_URL?: string;
  HOST_NAME?: string;
  ENABLE_CACHE_WARMING?: string;
  CACHE_WARMING_INTERVAL?: string;
  ADDON_PASSWORD?: string;
  ADMIN_KEY?: string;
  [key: string]: string | undefined;
}
