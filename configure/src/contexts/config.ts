// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { BuilderEntry, CatalogRowOptions } from '@shared/types';
import type { MergeMode } from '@shared/mergeModes';

export type TagColorKey =
  | 'blue' | 'green' | 'red' | 'violet' | 'amber' | 'cyan'
  | 'pink' | 'emerald' | 'orange' | 'indigo' | 'rose' | 'slate';

export const MAX_TAG_NAME_LENGTH = 32;

export interface TagDef {
  name: string;
  color: TagColorKey;
  /** Cap this profile installs with. Absent or 'None' means it adds no limit. */
  ageRating?: string;
  /** Only meaningful alongside ageRating. Absent means unrated titles show. */
  allowUnratedContent?: boolean;
  viewingHours?: { start: string; end: string };
  allowDownloads?: boolean;
  hideKeywords?: string[];
  hideWords?: string[];
  hideGenres?: string[];
  /** Catalogs and search keep only titles with one of these genres. */
  onlyGenres?: string[];
}

export type CardService = 'simkl' | 'mdblist' | 'publicmetadb' | 'anilist' | 'mal';

/** Accounts a user who is someone else holds, in the top level's field names. */
export interface JellyfinUserAccounts {
  apiKeys?: { simklTokenId?: string; mdblist?: string; publicmetadb?: string; anilistTokenId?: string; malTokenId?: string };
  simklWatchTracking?: boolean;
  mdblistWatchTracking?: boolean;
  publicmetadbWatchTracking?: boolean;
  anilistWatchTracking?: boolean;
  malWatchTracking?: boolean;
  watchTracking?: Partial<Record<CardService, { movie?: boolean; series?: boolean }>>;
  publicmetadbWatchlist?: string;
  labels?: Partial<Record<CardService, string>>;
}

export type SkipProvider = 'publicmetadb' | 'aniskip' | 'introdb';
/** Providers in the order they are asked; a list leaves out the ones switched off. */
export type SkipSource = 'auto' | 'off' | SkipProvider | SkipProvider[];

/** `app` leaves the picture to each app. */
export type ContinueWatchingArt = 'app' | 'thumbnail' | 'landscape' | 'background' | 'poster';

/** The Live TV groups picked for a user, from one playback addon. */
export interface LiveTvPick {
  addon: string;
  groups: string[];
  /** Whether nothing else can be reached, and whether the user had a rating when that was chosen. */
  only?: { on: boolean; rated: boolean };
}

/** A user on the Jellyfin sign-in screen, made of the profile tags it picks. */
export interface JellyfinUser {
  id: string;
  name: string;
  /** Picture address. Absent shows the client's own placeholder. */
  avatar?: string;
  /** Catalogs carrying any of these are in; none means every catalog. */
  tags: string[];
  /** Catalogs and collections carrying any of these are left out, whatever else they carry. */
  hiddenTags?: string[];
  /** Whether this user is the same person as the account, sharing its watch history and trackers. */
  trackers?: boolean;
  /** Absent follows the main user. */
  trackerSource?: 'auto' | 'off' | 'mdblist' | 'trakt' | 'simkl' | 'publicmetadb' | 'anilist' | 'mal';
  skipSource?: SkipSource;
  /** A play stopped in the end credits counts as watched. */
  creditsWatched?: boolean;
  watchlistServices?: string[];
  /** Overrides the configuration's stream addon for this user. */
  streamUrl?: string;
  /** Art this user's Continue Watching and Next Up show. Absent follows the one set for everyone. */
  continueWatchingArt?: ContinueWatchingArt;
  liveTv?: LiveTvPick;
  /** Accounts this card holds for itself, when it isn't `trackers`. */
  accounts?: JellyfinUserAccounts;
  /** Extra names AIOStreams handoff events may address this user by. */
  handoffNames?: string[];
  /** 4 to 12 digits as typed, or the hash the server saved it as. */
  pin?: string;
}

export interface CatalogConfig {
  id: string;
  name: string;
  type: 'movie' | 'series' | 'anime' | 'all';
  enabled: boolean;
  tags?: string[];
  source: 'tmdb' | 'tvdb' | 'mal' | 'tvmaze' | 'mdblist' | 'trakt' | 'streaming' | 'stremthru' | 'custom' | 'anilist' | 'letterboxd' | 'simkl' | 'movielens' | 'flixpatrol' | 'publicmetadb' | 'recommendations' | 'merged' | 'lumiere' | 'aiom' | 'handpicked'; // Keep source as the display label
  sourceUrl?: string; // Store the actual URL for StremThru and custom catalogs
  showInHome: boolean;
  genres?: string[]; // Optional genres array for catalogs that support genre filtering
  manifestData?: any; // Store original manifest data for advanced features like skip support
  // MDBList, Trakt, and AniList sorting options
  sort?: 'rank' | 'score' | 'usort' | 'score_average' | 'released' | 'releasedigital' | 'imdbrating' | 'imdbvotes' | 'last_air_date' | 'imdbpopular' | 'tmdbpopular' | 'rogerebert' | 'sort_title' | 'rtomatoes' | 'rtaudience' | 'metacritic' | 'myanimelist' | 'letterrating' | 'lettervotes' | 'budget' | 'revenue' | 'runtime' | 'title' | 'added' | 'random' | 'default' | 'MEDIA_ID' | 'SCORE' | 'STATUS' | 'PROGRESS' | 'PROGRESS_VOLUMES' | 'REPEAT' | 'PRIORITY' | 'STARTED_ON' | 'FINISHED_ON' | 'ADDED_TIME' | 'UPDATED_TIME' | 'MEDIA_TITLE_ROMAJI' | 'MEDIA_TITLE_ENGLISH' | 'MEDIA_TITLE_NATIVE' | 'MEDIA_POPULARITY' | 'popularity' | 'percentage' | 'votes' | 'my_rating' | 'watched' | 'collected' | 'tmdb_rating' | 'rt_tomatometer' | 'rt_audience' | 'metascore' | 'tmdb_votes' | 'popularity' | 'release_date' | 'vote_average';
  order?: 'asc' | 'desc';
  // Trakt sorting direction
  sortDirection?: 'asc' | 'desc';
  // Custom cache TTL for MDBList catalogs (in seconds, defaults to 24 hours)
  cacheTTL?: number;
  // Display type override - if defined, used in manifest instead of original type (free-form string)
  displayType?: string;
  // Genre selection for MDBList catalogs - which genre set to use
  genreSelection?: 'standard' | 'anime' | 'all';
  // MDBList external list score filters
  filter_score_min?: number;
  filter_score_max?: number;
  // Minimum TMDB vote count filter (tmdb.year catalog)
  minVotes?: number;
  // Enable RPDB for this catalog (for poster enhancements)
  enableRatingPosters?: boolean;
  // Randomize items within each page on every load
  randomizePerPage?: boolean;
  // Page size for custom/StremThru catalogs (default: 100)
  pageSize?: number;
  /** If set, this catalog is absorbed into a merged catalog and hidden from UI/manifest */
  mergedInto?: string;
  row?: CatalogRowOptions;
  // List metadata (item count, privacy, author, description, AniList-specific fields, Trakt Up Next settings, Letterboxd-specific fields, TMDB-specific fields)
  metadata?: {
    /** What a handpicked list was asked for, so it can be made again where the list itself is not held. */
    handpicked?: { request: string; kinds: Array<'movie' | 'series' | 'anime'> };
    itemCount?: number;
    privacy?: string;
    author?: string;
    description?: string;
    // AniList-specific metadata
    username?: string;
    listName?: string;
    isCustomList?: boolean;
    posterShape?: 'poster' | 'landscape';
    useUpstreamArt?: boolean;
    upstreamArtMode?: 'posters';
    // Trakt Up Next metadata
    useShowPosterForUpNext?: boolean;
    upNextSort?: 'watched' | 'aired';
    includeAnimeInUpNext?: boolean;
    // Trakt Calendar metadata
    airingSoonDays?: number;
    // Letterboxd-specific metadata
    isWatchlist?: boolean;
    // PublicMetaDB list visibility and kind, as the API reports them
    isPublic?: boolean;
    listType?: string;
    hideUnreleased?: boolean;
    excludeAnime?: boolean;
    hideWatchedTrakt?: boolean;
    hideWatchedAnilist?: boolean;
    hideWatchedMdblist?: boolean;
    hideWatchedSimkl?: boolean;
    hideUnreleasedDigital?: boolean;
    hideUnreleasedShows?: boolean;
    identifier?: string;
    url?: string;
    slug?: string;
    // TMDB-specific metadata
    listId?: string;
    listDescription?: string;
    mediatype?: string;
    traktEndpoint?: string;
    countrySlug?: string;
    discover?: {
      version?: number;
      source?: 'tmdb' | 'tvdb' | 'anilist' | 'simkl' | 'mal' | 'mdblist';
      mediaType?: 'movie' | 'tv' | 'series' | 'anime';
      params?: Record<string, string | number | boolean>;
      formState?: Record<string, any>;
    };
    discoverParams?: Record<string, string | number | boolean>;
    // Simkl-specific metadata
    interval?: 'today' | 'week' | 'month';
    pageSize?: number; // Results per page for Simkl trending and watchlist catalogs (default: 50)
    status?: 'watching' | 'plantowatch' | 'hold' | 'completed' | 'dropped'; // Status for Simkl watchlist catalogs
    watchlistSort?: 'added' | 'released' | 'released_asc';
    /** Source references for merged catalogs (id starts with 'merged.') */
    mergedSources?: Array<{
      catalogId: string;       // source catalog id, e.g. "tmdb.top"
      catalogType: string;     // source catalog type at merge time
      originalEnabled: boolean;
      originalShowInHome: boolean;
      /** Shown in place of the source's own name when the merge filters by source. */
      label?: string;
    }>;
    mergeMode?: MergeMode;
    /** The merge's one filter lists its sources instead of genres. */
    filterBySource?: boolean;
    // MovieLens-specific metadata
    sortBy?: string;
    sortDirection?: string;
    tags?: string;
    minYear?: number;
    maxYear?: number;
    minPop?: number;
    maxDaysAgo?: number;
    maxFutureDays?: number;
    includeRated?: boolean;
    listUserId?: number | string;
    /**
     * Recommendation rows only, and named apart from the `order` and `minVotes`
     * above, which are a sort direction and a TMDB filter and mean other things.
     * Unset follows whatever was set for every row.
     */
    pickOrder?: 'suggested' | 'popular' | 'acclaimed' | 'balanced';
    pickMinVotes?: number;
    /** Only offered to a Jellyfin card that holds the account backing this catalog. */
    accountsOnly?: boolean;
    accountOwner?: string;
  };
}

export interface SearchConfig {
    id: string;
    name: string;
    type: 'movie' | 'series' | 'anime';
    enabled: boolean;
}

export type WatchTrackingService =
  | 'simkl'
  | 'anilist'
  | 'mal'
  | 'mdblist'
  | 'publicmetadb';

export interface WatchTrackingMediaTypes {
  movie?: boolean;
  series?: boolean;
}

export type WatchTrackingConfig = Partial<
  Record<WatchTrackingService, WatchTrackingMediaTypes>
>;

/**
 * One manager destination. The API key never lives here: keyId points at the row
 * holding it, the same indirection the OAuth integrations use, so a shared config
 * export cannot carry someone's credentials.
 */
export interface ManagerAccount {
  id: string;
  managerId: string;
  label: string;
  instanceUrl: string;
  keyId?: string;
  /** Tag profile this account receives. Empty or absent means the default install. */
  profileTags?: string[];
  /** Included when a manifest change offers to re-sync everything at once. */
  autoSync?: boolean;
  lastSyncedAt?: string;
}

export type NotificationEvent = 'started' | 'paused' | 'resumed' | 'finished' | 'stopped' | 'marked' | 'unmarked' | 'episode';
export type NotificationKind = 'discord' | 'homeassistant' | 'json' | 'voicemonkey';

export interface NotificationLink {
  id: string;
  name: string;
  enabled: boolean;
  kind: NotificationKind;
  url?: string;
  secret?: string;
  voiceMonkey?: {
    token: string;
    mode: 'trigger' | 'announce';
    startDevice?: string;
    stopDevice?: string;
    speaker?: string;
  };
  /** Person keys ('main' or a household person's id); empty means everyone. */
  people: string[];
  events: NotificationEvent[];
  createdAt?: number;
}

export interface AppConfig {
  language: string;
  addonName: string;
  includeAdult: boolean;
  blurThumbs: boolean;
  showPrefix: boolean;
  showMetaProviderAttribution: boolean;
  hideErrors?: boolean;
  criticRatings?: boolean;
  castCount: number;
  displayAgeRating: boolean;
  contentRatingCountry?: string;
  providers: {
    movie: string;
    series: string;
    anime: string;
    anime_id_provider: 'kitsu' | 'mal' | 'imdb';
    /** If true, use anime meta provider for any catalog item detected as anime after IMDb mapping */
    forceAnimeForDetectedImdb: boolean;
  };
  artProviders: {
    movie: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb' | {
      poster: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
      background: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
      logo: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
    };
    series: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb' | {
      poster: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
      background: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
      logo: 'meta' | 'tmdb' | 'tvdb' | 'fanart' | 'imdb';
    };
    anime: 'meta' | 'mal' | 'anilist' | 'tvdb' | 'fanart' | 'imdb' | {
      poster: 'meta' | 'mal' | 'anilist' | 'tvdb' | 'fanart' | 'imdb';
      background: 'meta' | 'mal' | 'anilist' | 'tvdb' | 'fanart' | 'imdb';
      logo: 'meta' | 'mal' | 'anilist' | 'tvdb' | 'fanart' | 'imdb';
    };
    englishArtOnly: boolean;
    originalLangFallback: boolean;
  };
  tvdbSeasonType: string;
  animeEpisodeDates?: 'provider' | 'earliest' | 'dub';
  /** Where trailers come from: the metadata provider ('default', also when absent) or a trailer addon */
  trailerProvider?: 'default' | 'addon';
  /** Manifest URL of the trailer addon; its own options travel in the URL */
  trailerAddonUrl?: string;
  tvdbEpisodeOrders?: Record<string, string>;
  tvdbNormalizeYearSeasons?: boolean;
  tvdbShowSeasonNumbering?: Record<string, 'years' | 'sequential'>;
  mal: {
    skipFiller: boolean;
    skipRecap: boolean;
    allowEpisodeMarking: boolean;
    skipMixedFiller?: boolean;
    /** If true, prefer IMDb IDs for catalog and search items when available */
    useImdbIdForCatalogAndSearch?: boolean;
  };
  tmdb: {
    scrapeImdb: boolean;
    forceLatinCastNames?: boolean;
  };
  apiKeys: {
    gemini: string;
    tmdb: string;
    tvdb: string;
    fanart: string;
    rpdb: string;
    topPoster: string;
    mdblist: string;
    openrouter: string;
    traktTokenId?: string;
    simklTokenId?: string;
    anilistTokenId?: string;
    malTokenId?: string;
    movieLensCredId?: string;
    publicmetadb?: string;
    customDescriptionBlurb?: string;
    /** A key for a web search engine's hosted API, under the engine's id. */
    [engine: string]: string | undefined;
  };
  /**
   * Legacy single-account manager credentials, keyed by manager id, with the API key
   * stored inline. Read so an existing config migrates, never written.
   * @deprecated superseded by managerAccounts
   */
  managers?: Record<string, {
    instanceUrl?: string;
    apiKey?: string;
  }>;
  /** Addon manager destinations. One entry is one account on one manager instance. */
  managerAccounts?: ManagerAccount[];
  /** Poster rating provider: 'none' to disable rating posters, 'rpdb' for RatingPosterDB, 'top' for Top Poster API, or 'custom' for custom URL patterns */
  posterRatingProvider?: 'none' | 'rpdb' | 'top' | 'custom';
  usePosterProxy: boolean;
  mdblistWatchTracking: boolean;
  anilistWatchTracking: boolean;
  malWatchTracking?: boolean;
  simklWatchTracking: boolean;
  simklSyncInterval?: number;
  traktWatchTracking: boolean;
  publicmetadbWatchTracking: boolean;
  /** Optional per-service filters. Missing media-type flags preserve legacy behavior and are treated as enabled. */
  watchTracking?: WatchTrackingConfig;
  /** If true, keep RPDB posters for items in Continue Watching and Library (default: true). When disabled, RPDB posters are removed since catalog context is unavailable. */
  enableRatingPostersForLibrary?: boolean;
  /** If true, display a "⭐ Rate Me" genre button in meta pages that links to the rating page */
  showRateMeButton?: boolean;
  ageRating: string;
  allowUnratedContent?: boolean;
  sfw: boolean;
  hideUnreleasedDigital: boolean;
  hideUnreleasedDigitalSearch: boolean;
  hideUnreleasedShows: boolean;
  hideUnreleasedShowsSearch: boolean;
  hideWatchedTrakt?: boolean;
  hideWatchedAnilist?: boolean;
  hideWatchedMdblist?: boolean;
  hideWatchedSimkl?: boolean;
  exclusionKeywords?: string;
  regexExclusionFilter?: string;
  exclusionGenres?: string;
  exclusionTmdbKeywords?: string[];
  catalogSetupComplete?: boolean;
  // AI Catalog Builder model, per provider. Unset falls back to the AI search
  // model when its provider matches, then to the provider default.
  ai_catalog?: {
    gemini_model?: string;
    openrouter_model?: string;
  };
  /** Model overrides for the recommendation catalogs. */
  recommendations?: {
    provider?: 'gemini' | 'openrouter';
    gemini_model?: string;
    openrouter_model?: string;
    /** Which watch histories the profile is built from. */
    sources?: 'simkl' | 'mdblist' | 'both' | 'local';
    profiles?: Record<string, { sources?: 'same' | 'simkl' | 'mdblist' | 'both' | 'local' }>;
    /** Gemini google_search grounding, or the OpenRouter :online suffix. Off unless set. */
    web_search?: boolean;
    /** A web search engine here (an id from /api/config) instead of the provider's own search. */
    web_search_via?: string;
    /**
     * How much thinking the model may spend before it answers. Billed and
     * counted against the same reply budget as the answer, so a high setting
     * can leave a long list with no room to finish. OpenRouter only.
     */
    reasoning_effort?: 'none' | 'minimal' | 'low' | 'medium' | 'high';
    /**
     * How much a series left unfinished counts against it. Stalling is weak
     * evidence: people stop because a season ended or they forgot, not only
     * because they lost interest.
     */
    stalled_weight?: 'ignore' | 'note' | 'mild' | 'dislike';
    /** Days without an episode before an unfinished title reads as set aside. */
    stale_after_days?: number;
    /**
     * How often the rows are written again. Each rebuild is a large model call
     * that is charged for, so nothing shorter than six hours is offered.
     */
    refresh_hours?: number;
    /**
     * How a built row is arranged. Applied when the row is read, so changing it
     * rearranges what exists rather than costing a rebuild.
     */
    order?: 'suggested' | 'popular' | 'acclaimed' | 'balanced';
    /** Titles with fewer votes than this are dropped, whatever the ordering. */
    min_votes?: number;
    /** Opens each title's description with the model's reason for it. On unless set to false. */
    show_reasons?: boolean;
  };
  searchEnabled: boolean;
  sessionId: string;
  timezone?: string;
  catalogs: CatalogConfig[];
  deletedCatalogs?: string[];
  /** Collections and rows built in the Collections editor, served to Jellyfin clients and exported as Nuvio JSON */
  collections?: BuilderEntry[];
  /** Serve the collection layout's images through this instance's image cache. */
  collectionImagesViaCache?: boolean;
  search: {
    enabled: boolean; 
    // This is the switch for the AI layer.
    ai_enabled: boolean; 
    // This stores the primary keyword engine for each type.
    providers: {
        movie: 'tmdb.search' | 'tvdb.search' | 'trakt.search' | 'mdblist.search' | 'imdb.suggestions.search' | 'lumiere.search' | 'simkl.search';
        series: 'tmdb.search' | 'tvdb.search' | 'tvmaze.search' | 'trakt.search' | 'mdblist.search' | 'imdb.suggestions.search' | 'lumiere.search' | 'simkl.search';
        anime_movie: 'mal.search.movie' | 'kitsu.search.movie' | 'simkl.search.movie';
        anime_series: 'mal.search.series' | 'kitsu.search.series' | 'simkl.search.series';
        people_search_movie?: 'tmdb.people.search' | 'tvdb.people.search' | 'trakt.people.search' | 'lumiere.people.search';
        people_search_series?: 'tmdb.people.search' | 'tvdb.people.search' | 'trakt.people.search' | 'lumiere.people.search';
    };
    // New: per-engine enable/disable
    engineEnabled?: {
      [engine: string]: boolean;
    };
    // AI search provider and model
    ai_provider?: 'gemini' | 'openrouter';
    ai_model?: string;
    // Gemini google_search grounding tool. Off unless set.
    ai_web_search?: boolean;
    // OpenRouter :online suffix. On unless set to false.
    ai_openrouter_web_search?: boolean;
    // A web search engine here (an id from /api/config) instead of the provider's own search.
    ai_web_search_via?: string;
    // Optional keyword that must prefix a query for AI search to run. Blank = always run.
    // Only affects the AI catalog; regular search catalogs always see the original query.
    ai_trigger_keyword?: string;
    // RPDB enable/disable per search engine
    engineRatingPosters?: {
      [engine: string]: boolean;
    };
    // Custom names for search types (movie, series, anime_series, anime_movie, etc.)
    searchNames?: {
      [searchType: string]: string;
    };
    // Custom display types for search catalogs (overrides the default type in manifest)
    searchDisplayTypes?: {
      [searchType: string]: string;
    };
    // Order of search catalogs
    searchOrder?: string[];
    /** Tags per search catalog; an install naming tags carries only the search catalogs tagged with one. */
    tags?: {
      [searchType: string]: string[];
    };
  };
  streaming: string[];
  displayTypeOverrides?: {
    movie?: string;
    series?: string;
  };
  showDisabledCatalogs?: boolean;
  tags?: TagDef[];
  catalogModeOnly?: boolean;
  collectionCatalogs?: boolean;
  /** Leave Stremio-only catalogs (such as Calendar videos) out of the manifest. */
  hideStremioCatalogs?: boolean;
  /** Install URL of a stream addon the Jellyfin server delegates playback to. */
  jellyfinStreamUrl?: string;
  jellyfinResolveOnOpen?: boolean;
  jellyfinUpcomingMode?: 'airing';
  /** Films in Upcoming and the calendar are dated by their first home release. Release date when unset. */
  jellyfinFilmDates?: 'home';
  /** Popular films coming out that calendars list, watchlisted or not. None when unset. */
  jellyfinPopularReleases?: 'digital' | 'cinema' | 'both';
  /** Art Continue Watching and Next Up show for every item. Each app's own choice when unset. */
  jellyfinContinueWatchingArt?: ContinueWatchingArt;
  /** Where theme songs apps play on a title's page come from. None when unset. */
  jellyfinThemeSongs?: 'animethemes';
  /** Address of a JSON file of theme songs, for what the source above has none for. */
  jellyfinThemeSongsIndex?: string;
  /** Clips apps play before a film, picked for the version about to play. */
  jellyfinIntros?: import('@shared/introFormats').IntroClip[];
  /** Where a title's similar titles come from. TMDB when unset. */
  jellyfinSimilarSource?: 'simkl';
  jellyfinLatestRows?: boolean;
  jellyfinMarkUnaired?: boolean;
  /** SyncPlay lists the release another member is playing first. On when unset. */
  jellyfinMatchReleases?: boolean;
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
  /** The secret part of that link; a new one stops the old link. */
  mediaServerWebhookKey?: string;
  /** Where plays, marks and new episodes are sent: Discord, Alexa through Voice Monkey, or any JSON receiver. */
  notificationLinks?: NotificationLink[];
  /** Password a Jellyfin client signs in with, for accounts that have no configuration password. */
  jellyfinAppPassword?: string;
  /** Tracker the Jellyfin resume shelf reads from. `auto` picks a capable one. */
  jellyfinResumeSource?: 'auto' | 'off' | 'mdblist' | 'trakt' | 'simkl' | 'publicmetadb' | 'anilist' | 'mal';
  /** Name and picture of the main Jellyfin user, the configuration itself. */
  jellyfinUserName?: string;
  jellyfinUserAvatar?: string;
  /** The main user's PIN: 4 to 12 digits as typed, or the hash the server saved it as. */
  jellyfinUserPin?: string;
  jellyfinUserLiveTv?: LiveTvPick;
  jellyfinUserTags?: string[];
  jellyfinUserHiddenTags?: string[];
  jellyfinUserHandoffNames?: string[];
  jellyfinSkipSource?: SkipSource;
  jellyfinCreditsWatched?: boolean;
  jellyfinWatchlistServices?: string[];
  jellyfinUsers?: JellyfinUser[];
  customPosterUrlPattern?: string;
  customBackgroundUrlPattern?: string;
  customLandscapeUrlPattern?: string;
  customLogoUrlPattern?: string;
  customThumbnailUrlPattern?: string;
}
