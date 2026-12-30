// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import type { WebSearchEngineInfo } from '@/hooks/useWebSearch';
import { setSimklListMinTTL } from '@/lib/catalogTTL';
import { AppConfig, CatalogConfig, SearchConfig } from "./config";
import { compressToEncodedURIComponent, decompressFromEncodedURIComponent } from 'lz-string';
import { allCatalogDefinitions, allSearchProviders } from "@/data/catalogs";
import { canonicalTimezone } from '@/data/timezones';
import { LoadingScreen } from "@/components/LoadingScreen"; 
import { declaresStremioEvents, hasAnyWatchTrackingEnabled } from '@/lib/watchTracking';
import { reconcileTagRegistry } from '@/lib/catalogShare';
import { keepCollectionsInPlace } from '@shared/homeOrder';
import type { CollectionDraft } from '@shared/types';

interface AuthState {
  authenticated: boolean;
  userUUID: string | null;
  password: string | null; // ephemeral, in-memory only
  installUrl?: string | null;
}

export interface InstanceLimits {
  maxCatalogs: number | null;
  collectionImportCatalogCap: number;
  maxEpisodeOrders: number;
}

interface ConfigContextType {
  config: AppConfig;
  setConfig: React.Dispatch<React.SetStateAction<AppConfig>>;
  addonVersion: string;
  resetConfig: () => Promise<void>;
  auth: AuthState;
  setAuth: React.Dispatch<React.SetStateAction<AuthState>>;
  hasBuiltInTvdb: boolean;
  hasBuiltInTmdb: boolean;
  hasBuiltInMdblist: boolean;
  hasBuiltInRpdb: boolean;
  hasBuiltInGemini: boolean;
  /** OpenRouter requests go to another OpenAI-compatible API the instance names; null until the instance answers. */
  aiCustomEndpoint: boolean | null;
  /** The web search engines, and the one this instance offers every user without a key of their own. */
  webSearch: { engines: WebSearchEngineInfo[]; instance: string | null };
  traktSearchEnabled: boolean;
  simklSearchEnabled: boolean;
  lumiereEnabled: boolean;
  jikanEnabled: boolean;
  aiCatalogMaxPerRequest: number;
  anilistRequiresAuth: boolean;
  catalogTTL: number;
  /** Instance ceiling on enabled catalogs, null when unset. */
  maxCatalogs: number | null;

  /** Fallback ceiling for a collection import when maxCatalogs is unset. */
  collectionImportCatalogCap: number;
  maxEpisodeOrders: number;
  /** Re-reads the instance limits, which the dashboard can change mid-session. */
  refreshInstanceLimits: () => Promise<InstanceLimits | null>;
  isLoading: boolean;
  sessionId: string;
  setSessionId: (sessionId: string) => void;
  manifestFingerprint: React.MutableRefObject<string | null>;
  manifestChangedSinceInstall: () => boolean;
  markManifestInstalled: () => void;
}

const ConfigContext = createContext<ConfigContextType | undefined>(undefined);

const CONFIG_STORAGE_KEY = 'stremio-addon-config';

let initialConfigFromSources: AppConfig | null = null;
let hasInitialized = false;
const DEFAULT_SEARCH_ORDER = [
  'movie',
  'series',
  'tvdb.collections.search',
  'gemini.search',
  'anime_series',
  'anime_movie',
  'people_search_movie',
  'people_search_series',
];

function initializeConfigFromSources(): AppConfig | null {
  if (hasInitialized) {
    return initialConfigFromSources;
  }
  hasInitialized = true;

  let loadedConfig: any = null; 

  try {
    const pathParts = window.location.pathname.split('/');
    const configStringIndex = pathParts.findIndex(p => p.toLowerCase() === 'configure');
    
    const stremioIndex = pathParts.findIndex(p => p.toLowerCase() === 'stremio');
    const isStremioUserUrl = stremioIndex !== -1 &&
                            (configStringIndex === stremioIndex + 2 ||
                             configStringIndex === stremioIndex + 3);

    if (configStringIndex > 0 && pathParts[configStringIndex - 1] && !isStremioUserUrl) {
      const decompressed = decompressFromEncodedURIComponent(pathParts[configStringIndex - 1]);
      if (decompressed) {
        console.log('[Config] Initializing from URL.');
        loadedConfig = JSON.parse(decompressed);
        window.history.replaceState({}, '', '/configure');
      }
    }
  } catch (e) { /* Fall through */ }

  // Note: localStorage initialization removed - configurations now stored in database

  if (loadedConfig) {
    const providers = loadedConfig.search?.providers;
    if (providers && providers.anime) {
      console.log("[Config Migration] Old 'anime' provider found. Upgrading configuration...");
      
      providers.anime_movie = providers.anime_movie || 'mal.search.movie';
      providers.anime_series = providers.anime_series || 'mal.search.series';
      
      delete providers.anime;
      
      // Migration completed - config will be saved to database when user saves
    }
  }

  initialConfigFromSources = loadedConfig;
  return initialConfigFromSources;
}


// --- Define the initial, default state for a new user ---
const initialConfig: AppConfig = {
  language: "en-US",
  addonName: "",
  includeAdult: false,
  blurThumbs: false,
  showPrefix: false,
  showMetaProviderAttribution: false,
  castCount: 10,
  displayAgeRating: false,
  showDisabledCatalogs: false,
  sfw: false,
  hideUnreleasedDigital: false,
  hideUnreleasedDigitalSearch: false,
  hideUnreleasedShows: false,
  hideUnreleasedShowsSearch: false,
  hideWatchedTrakt: false,
  hideWatchedAnilist: false,
  hideWatchedMdblist: false,
  hideWatchedSimkl: false,
  providers: { movie: 'tmdb', series: 'tvdb', anime: 'mal', anime_id_provider: 'imdb', forceAnimeForDetectedImdb: false },
  artProviders: { 
    movie: { poster: 'meta', background: 'meta', logo: 'meta' },
    series: { poster: 'meta', background: 'meta', logo: 'meta' },
    anime: { poster: 'meta', background: 'imdb', logo: 'imdb' },
    englishArtOnly: false,
    originalLangFallback: false
  },
  tvdbSeasonType: 'default',
  animeEpisodeDates: 'provider',
  tvdbNormalizeYearSeasons: true,
  mal: {
    skipFiller: false, 
    skipRecap: false,
    allowEpisodeMarking: false,
    skipMixedFiller: false,
    useImdbIdForCatalogAndSearch: false,
  },
  tmdb: {
    scrapeImdb: false,
    forceLatinCastNames: false,
  },
  apiKeys: {
    gemini: "",
    tmdb: "",
    tvdb: "",
    fanart: "",
    rpdb: "",
    topPoster: "",
    mdblist: "",
    openrouter: "",
    publicmetadb: "",
  },
  posterRatingProvider: 'none' as 'none' | 'rpdb' | 'top' | 'custom',
  usePosterProxy: true,
  mdblistWatchTracking: false,
  anilistWatchTracking: false,
  malWatchTracking: false,
  simklWatchTracking: false,
  traktWatchTracking: false,
  publicmetadbWatchTracking: false,
  enableRatingPostersForLibrary: true, // Default to enabled - keep Rating Posters for library items
  showRateMeButton: false, // Default to disabled - user must enable to show rate button
  ageRating: 'None',
  allowUnratedContent: true,
  searchEnabled: true,
  sessionId: "",
  catalogSetupComplete: false,
  timezone: canonicalTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
  catalogs: allCatalogDefinitions
    .map(c => ({
      id: c.id,
      name: c.name,
      type: c.type,
      source: c.source,
      enabled: c.isEnabledByDefault || false,
      showInHome: c.showOnHomeByDefault || false,
      enableRatingPosters: true, // Default to enabled for new catalogs
      randomizePerPage: false,
    })),
  search: {
    enabled: true,
    ai_enabled: false,
    ai_provider: 'gemini',
    ai_model: 'gemini-2.5-flash',
    ai_trigger_keyword: '',
    providers: {
      movie: 'tmdb.search',
      series: 'tvdb.search',
      anime_movie: 'mal.search.movie',
      anime_series: 'mal.search.series',
      people_search_movie: 'tmdb.people.search',
      people_search_series: 'tmdb.people.search',
    },
    engineEnabled: {
      'tmdb.search': true,
      'tvdb.search': true,
      'tvdb.collections.search': false,
      'tvmaze.search': true,
      'trakt.search': true,
      'mdblist.search': true,
      'imdb.suggestions.search': true,
      'lumiere.search': true,
      'simkl.search': true,
      'simkl.search.movie': true,
      'simkl.search.series': true,
      'people_search_movie': false,
      'people_search_series': false,
      'mal.search.movie': true,
      'mal.search.series': true,
    },
    searchNames: {},
    searchOrder: DEFAULT_SEARCH_ORDER,
  },
  streaming: [], // Added to satisfy AppConfig interface
  customPosterUrlPattern: '',
  customBackgroundUrlPattern: '',
  customLandscapeUrlPattern: '',
  customLogoUrlPattern: '',
};

const defaultCatalogs = allCatalogDefinitions.map(c => ({
  id: c.id,
  name: c.name,
  type: c.type,
  source: c.source,
  enabled: c.isEnabledByDefault || false,
  showInHome: c.showOnHomeByDefault || false,
  enableRatingPosters: true, // Default to enabled for new catalogs
  randomizePerPage: false,
}));


function getManifestFingerprint(config: AppConfig): string {
  const catalogFingerprint = (config.catalogs || []).map(c => ({
    id: c.id,
    type: c.type,
    enabled: c.enabled,
    name: c.name,
    displayType: c.displayType,
    showInHome: c.showInHome,
  }));

  const subtitlesResource = hasAnyWatchTrackingEnabled(config);
  const stremioEvents = declaresStremioEvents(config);
  const collectionCatalogs = !config.catalogModeOnly && config.collectionCatalogs !== false;
  const collections = collectionCatalogs
    ? (config.collections || [])
        .filter((entry): entry is CollectionDraft => entry.kind === 'collection')
        .map((entry) => ({ id: entry.id, title: entry.title, after: entry.after ? { id: entry.after.id, type: entry.after.type } : null }))
    : [];

  return JSON.stringify({
    catalogs: catalogFingerprint,
    addonName: config.addonName,
    catalogModeOnly: config.catalogModeOnly,
    collectionCatalogs,
    collections,
    hideStremioCatalogs: config.hideStremioCatalogs === true,
    showRateMeButton: config.showRateMeButton,
    subtitlesResource,
    stremioEvents,
    showPrefix: config.showPrefix,
    language: config.language,
    search: {
      enabled: config.search?.enabled,
      engineEnabled: config.search?.engineEnabled,
      searchNames: config.search?.searchNames,
      searchDisplayTypes: config.search?.searchDisplayTypes,
      searchOrder: config.search?.searchOrder,
      ai_enabled: config.search?.ai_enabled,
    },
  });
}

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const [addonVersion, setAddonVersion] = useState<string>(' ');
  const [preloadedConfig] = useState(initializeConfigFromSources);
  const [auth, setAuth] = useState<AuthState>({ authenticated: false, userUUID: null, password: null });
  const [config, setStoredConfig] = useState<AppConfig>(() => {
    if (preloadedConfig) {
      let hydratedCatalogs: CatalogConfig[] = [...defaultCatalogs] as CatalogConfig[];
      
      if (preloadedConfig.catalogs && preloadedConfig.catalogs.length > 0) {
          const userCatalogSettings = new Map(
              preloadedConfig.catalogs.map(c => {
                const settings: CatalogConfig = {
                  id: c.id,
                  name: c.name,
                  type: c.type as any,
                  source: c.source as any,
                  enabled: c.enabled,
                  showInHome: c.showInHome,
                };
                if (c.enableRatingPosters !== undefined) settings.enableRatingPosters = c.enableRatingPosters;
                if (c.randomizePerPage !== undefined) settings.randomizePerPage = c.randomizePerPage;
                if (c.displayType !== undefined) settings.displayType = c.displayType;
                if (c.cacheTTL !== undefined) settings.cacheTTL = c.cacheTTL;
                if (c.genreSelection !== undefined) settings.genreSelection = c.genreSelection;
                if (c.sort !== undefined) settings.sort = c.sort;
                if (c.order !== undefined) settings.order = c.order;
                if (c.pageSize !== undefined) settings.pageSize = c.pageSize;
                if (c.metadata !== undefined) settings.metadata = c.metadata;
                return [`${c.id}-${c.type}`, settings];
              })
          );

          // Always merge in new catalogs from allCatalogDefinitions
          // MIGRATION: Ensure all catalogs from allCatalogDefinitions are present in user configs
          const userCatalogKeys = new Set(preloadedConfig.catalogs.map(c => `${c.id}-${c.type}`));
          const missingCatalogs = defaultCatalogs.filter(def => !userCatalogKeys.has(`${def.id}-${def.type}`));
          const mergedCatalogs = [
            ...missingCatalogs,
            ...preloadedConfig.catalogs
          ];

          hydratedCatalogs = mergedCatalogs.map(defaultCatalog => {
              const key = `${defaultCatalog.id}-${defaultCatalog.type}`;
              if (userCatalogSettings.has(key)) {
                  const catalog = { ...defaultCatalog, ...userCatalogSettings.get(key) } as CatalogConfig;
                  
                  // MIGRATION: Fix invalid sort values for streaming catalogs
                  if (catalog.source === 'streaming') {
                    const validStreamingSorts = ['popularity', 'release_date', 'vote_average', 'revenue'];
                    if (!catalog.sort || !validStreamingSorts.includes(catalog.sort as string)) {
                      catalog.sort = 'popularity';
                    }
                    if (!catalog.sortDirection) {
                      catalog.sortDirection = 'desc';
                    }
                  }
                  
                  return catalog;
              }
              return defaultCatalog as CatalogConfig;
          });

          // Remove the old forEach that pushed missing userCatalogs (now handled above)
      }
      // Hydrate search.engineEnabled
      const hydratedEngineEnabled = { ...initialConfig.search.engineEnabled, ...(preloadedConfig.search?.engineEnabled || {}) };
      const hydratedTags = reconcileTagRegistry(preloadedConfig.tags ?? [], hydratedCatalogs);
      return {
        ...initialConfig,
        ...preloadedConfig,
        catalogSetupComplete: true,
        apiKeys: { ...initialConfig.apiKeys, ...preloadedConfig.apiKeys },
        providers: { ...initialConfig.providers, ...preloadedConfig.providers },
        artProviders: (() => {
          const defaultArtProviders = initialConfig.artProviders;
          const userArtProviders = preloadedConfig.artProviders;
          
          if (!userArtProviders) return defaultArtProviders;
          
          // Migrate legacy string format to new nested format
          const migratedArtProviders = { ...defaultArtProviders };
          
          ['movie', 'series', 'anime'].forEach(contentType => {
            const userValue = userArtProviders[contentType];
            if (typeof userValue === 'string') {
              // Legacy format: convert single string to nested object
              migratedArtProviders[contentType] = {
                poster: userValue,
                background: userValue,
                logo: userValue
              };
            } else if (userValue && typeof userValue === 'object') {
              // New format: merge with defaults
              migratedArtProviders[contentType] = {
                ...defaultArtProviders[contentType],
                ...userValue
              };
            }
          });
          
          if (userArtProviders.englishArtOnly !== undefined) {
            migratedArtProviders.englishArtOnly = userArtProviders.englishArtOnly;
          }
          if (userArtProviders.originalLangFallback !== undefined) {
            migratedArtProviders.originalLangFallback = userArtProviders.originalLangFallback;
          }
          
          return migratedArtProviders;
        })(),
        search: {
          ...initialConfig.search,
          ...preloadedConfig.search,
          engineEnabled: hydratedEngineEnabled,
        },
        mal: { ...initialConfig.mal, ...preloadedConfig.mal },
        tmdb: { ...initialConfig.tmdb, ...preloadedConfig.tmdb },
        tags: hydratedTags.tags,
        catalogs: hydratedTags.catalogs,
      };
    }
    return initialConfig;
  });
  const [isLoading, setIsLoading] = useState(true);
  const [hasBuiltInTvdb, setHasBuiltInTvdb] = useState(false);
  const [hasBuiltInTmdb, setHasBuiltInTmdb] = useState(false);
  const [hasBuiltInMdblist, setHasBuiltInMdblist] = useState(false);
  const [hasBuiltInRpdb, setHasBuiltInRpdb] = useState(false);
  const [hasBuiltInGemini, setHasBuiltInGemini] = useState(false);
  const [aiCustomEndpoint, setAiCustomEndpoint] = useState<boolean | null>(null);
  const [webSearch, setWebSearch] = useState<{ engines: WebSearchEngineInfo[]; instance: string | null }>({ engines: [], instance: null });
  const [anilistRequiresAuth, setAnilistRequiresAuth] = useState(true);
  const [traktSearchEnabled, setTraktSearchEnabled] = useState(true);
  const [simklSearchEnabled, setSimklSearchEnabled] = useState(true);
  const [lumiereEnabled, setLumiereEnabled] = useState(false);
  const [jikanEnabled, setJikanEnabled] = useState(true);
  const [instanceLoaded, setInstanceLoaded] = useState(false);
  const [aiCatalogMaxPerRequest, setAiCatalogMaxPerRequest] = useState(20);
  const [catalogTTL, setCatalogTTL] = useState(86400); // Default to 24 hours
  const [maxCatalogs, setMaxCatalogs] = useState<number | null>(null);
  const [collectionImportCatalogCap, setCollectionImportCatalogCap] = useState(400);
  const [maxEpisodeOrders, setMaxEpisodeOrders] = useState(100);

  const setConfig = useCallback<React.Dispatch<React.SetStateAction<AppConfig>>>((action) => {
    setStoredConfig(prev => keepCollectionsInPlace(prev, typeof action === 'function' ? action(prev) : action));
  }, []);

  const refreshInstanceLimits = useCallback(async (): Promise<InstanceLimits | null> => {
    try {
      const response = await fetch('/api/config');
      if (!response.ok) return null;
      const env = await response.json();
      const limits: InstanceLimits = {
        maxCatalogs: env.maxCatalogs ?? null,
        collectionImportCatalogCap: env.collectionImportCatalogCap || 400,
        maxEpisodeOrders: env.maxEpisodeOrders || 100,
      };
      setCatalogTTL(env.catalogTTL || 86400);
      setSimklListMinTTL(env.simklListMinTTL);
      setMaxCatalogs(limits.maxCatalogs);
      setCollectionImportCatalogCap(limits.collectionImportCatalogCap);
      setMaxEpisodeOrders(limits.maxEpisodeOrders);
      // Returned as well as stored, so a caller acting on it now is not reading
      // state that React has not re-rendered yet.
      return limits;
    } catch {
      return null;
    }
  }, []);
  const manifestFingerprint = useRef<string | null>(null);

  useEffect(() => {
    if (!instanceLoaded || lumiereEnabled) return;
    if (!config.catalogs.some(c => c.source === 'lumiere' && c.enabled)) return;
    setConfig(prev => ({
      ...prev,
      catalogs: prev.catalogs.map(c => (c.source === 'lumiere' ? { ...c, enabled: false, showInHome: false } : c)),
    }));
  }, [instanceLoaded, lumiereEnabled, config.catalogs]);

  // --- THIS IS THE CORRECTED EFFECT ---
  useEffect(() => {
    let isMounted = true;
    const finalizeConfig = async () => {
      try {
        const envResponse = await fetch('/api/config');
        if (!isMounted) return;
        const envApiKeys = await envResponse.json();
        setAddonVersion(envApiKeys.addonVersion || ' ');
        setHasBuiltInTvdb(!!envApiKeys.hasBuiltInTvdb);
        setHasBuiltInTmdb(!!envApiKeys.hasBuiltInTmdb);
        setHasBuiltInMdblist(!!envApiKeys.hasBuiltInMdblist);
        setHasBuiltInRpdb(!!envApiKeys.hasBuiltInRpdb);
        setHasBuiltInGemini(!!envApiKeys.hasBuiltInGemini);
        setAiCustomEndpoint(!!envApiKeys.aiCustomEndpoint);
        setWebSearch({ engines: Array.isArray(envApiKeys.webSearch?.engines) ? envApiKeys.webSearch.engines : [], instance: envApiKeys.webSearch?.instance ?? null });
        setAnilistRequiresAuth(envApiKeys.anilistRequiresAuth ?? true);
        setTraktSearchEnabled(envApiKeys.traktSearchEnabled ?? true);
        setSimklSearchEnabled(envApiKeys.simklSearchEnabled ?? true);
        setLumiereEnabled(envApiKeys.lumiereEnabled ?? false);
        setJikanEnabled(envApiKeys.jikanEnabled ?? true);
        setInstanceLoaded(true);
        setAiCatalogMaxPerRequest(envApiKeys.aiCatalogMaxPerRequest || 20);
        setCatalogTTL(envApiKeys.catalogTTL || 86400);
        setSimklListMinTTL(envApiKeys.simklListMinTTL);
        setMaxCatalogs(envApiKeys.maxCatalogs ?? null);
        setCollectionImportCatalogCap(envApiKeys.collectionImportCatalogCap || 400);
        setMaxEpisodeOrders(envApiKeys.maxEpisodeOrders || 100);

        // Layer in the server keys with the correct priority.
        // We use `preloadedConfig` because it holds the user's saved data.
        setConfig(currentConfig => ({
          ...currentConfig,
          apiKeys: {
            ...initialConfig.apiKeys,   // Priority 3: Default empty strings
            ...envApiKeys,              // Priority 2: Server-provided keys
            ...preloadedConfig?.apiKeys, // Priority 1: User's saved keys (from URL or localStorage)
            // ALWAYS override customDescriptionBlurb from server - it's instance-specific, not user-specific
            customDescriptionBlurb: envApiKeys.customDescriptionBlurb,
          }
        }));

      } catch (e) {
        console.error("Could not fetch server-side keys.", e);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };
    finalizeConfig();
    return () => { isMounted = false; };
  }, []); // The empty dependency array is correct.

  // Snapshot the manifest fingerprint when config is first loaded or when auth changes (user logs in)
  useEffect(() => {
    if (!isLoading) {
      manifestFingerprint.current = getManifestFingerprint(config);
    }
  }, [isLoading, auth.authenticated, auth.userUUID]); // eslint-disable-line react-hooks/exhaustive-deps

  // Note: localStorage usage has been removed in favor of database storage
  // Configurations are now saved via the ConfigurationManager component

  const resetConfig = async () => {
    try {
      const envResponse = await fetch('/api/config');
      const envApiKeys = await envResponse.json();
      setConfig({
        ...initialConfig,
        catalogSetupComplete: true,
        apiKeys: { ...initialConfig.apiKeys, ...envApiKeys },
      });
    } catch (e) {
      // Fallback to pure defaults if env fetch fails
      setConfig(initialConfig);
    }
  };

  if (isLoading) {
    return <LoadingScreen message="Loading configuration..." />;
  }

  // Helper functions for sessionId
  const sessionId = config.sessionId || "";
  const setSessionId = (newSessionId: string) => {
    setConfig(prev => ({ ...prev, sessionId: newSessionId }));
  };

  // Whether the manifest differs from the last installed baseline, without mutating it.
  const manifestChangedSinceInstall = (): boolean => {
    const current = getManifestFingerprint(config);
    return manifestFingerprint.current !== null && current !== manifestFingerprint.current;
  };

  // Reset the baseline to the current manifest (call when the user (re)installs).
  const markManifestInstalled = (): void => {
    manifestFingerprint.current = getManifestFingerprint(config);
  };

  return (
    <ConfigContext.Provider value={{ config, setConfig, addonVersion, resetConfig, auth, setAuth, hasBuiltInTvdb, hasBuiltInTmdb, hasBuiltInMdblist, hasBuiltInRpdb, hasBuiltInGemini, aiCustomEndpoint, webSearch, catalogTTL, maxCatalogs, collectionImportCatalogCap, maxEpisodeOrders, refreshInstanceLimits, isLoading, sessionId, setSessionId, anilistRequiresAuth, traktSearchEnabled, simklSearchEnabled, lumiereEnabled, jikanEnabled, aiCatalogMaxPerRequest, manifestFingerprint, manifestChangedSinceInstall, markManifestInstalled }}>
      {children}
    </ConfigContext.Provider>
  );
}

export const useConfig = () => {
  const context = useContext(ConfigContext);
  if (context === undefined) {
    throw new Error('useConfig must be used within a ConfigProvider');
  }
  return context;
};
export type { AppConfig };

export type { CatalogConfig };
