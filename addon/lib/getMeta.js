// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
require("dotenv").config();
const Utils = require("../utils/parseProps");
const moviedb = require("./getTmdb");
const tvdb = require("./tvdb");
const imdb = require("./imdb");
const tvmaze = require("./tvmaze");
const { getImdbRating } = require("./getImdbRating");
const { to3LetterCode, to3LetterCodeResolved } = require('./language-map');
const { tvdbLanguageChain, pickTranslation, pickArtwork, classifyTvdbLocalization } = require('../utils/tvdbLanguage');
const jikan = require('./mal');
const TVDB_IMAGE_BASE = 'https://artworks.thetvdb.com';
const idMapper = require('./id-mapper');
const { resolveAnidbEpisodeFromTvdbEpisode } = require('./anime-list-mapper');
const fanart = require('../utils/fanart');
const { isAnime: isAnimeFunc } = require('../utils/isAnime');
const { tmdbImageUrl, tmdbLogoSize, tmdbBackdropSize, tmdbLandscapeSize, tmdbPosterSize } = require('../utils/tmdbImageSize');
const e = require("express");
const { resolveAllIds } = require('./id-resolver');
const { cacheWrapMeta, cacheWrapGlobal } = require('./getCache');
const { deriveStabilityStamp } = require('./metaColdStore');
function CATALOG_TTL() { return parseInt(process.env.CATALOG_TTL || 1 * 24 * 60 * 60, 10); }
const kitsu = require('./kitsu');
var nameToImdb = require("name-to-imdb");
const consola = require('consola');
const { cp } = require("fs");
const idMappings = require('./id-mappings.js');
const { withEpisodeOrder } = require('../utils/episodeOrder');
const { buildCertificationMap } = require('../utils/contentRating');
const { tmdbDetails, tvdbSeriesDetails, tvdbMovieDetails, tvmazeDetails, jikanDetails } = require('./metaDetails');
const { resolveSeriesRuntime } = require('./tmdbSeriesRuntime');


const logger = consola.withTag('Meta');

function _markDegraded(meta, degraded) {
  if (degraded && meta && typeof meta === 'object') meta.__degradedFallback = true;
  return meta;
}


/** Extract all resolved IDs as underscore-prefixed properties for post-processing */
function stampIds(allIds) {
  if (!allIds) return {};
  const stamps = {};
  if (allIds.tmdbId) stamps._tmdbId = String(allIds.tmdbId);
  if (allIds.tvdbId) stamps._tvdbId = String(allIds.tvdbId);
  if (allIds.imdbId) stamps._imdbId = allIds.imdbId;
  if (allIds.malId) stamps._malId = String(allIds.malId);
  if (allIds.kitsuId) stamps._kitsuId = String(allIds.kitsuId);
  if (allIds.anilistId) stamps._anilistId = String(allIds.anilistId);
  if (allIds.anidbId) stamps._anidbId = String(allIds.anidbId);
  return stamps;
}

const processLogo = (logoUrl) => {
  if (!logoUrl) return null;
  return logoUrl.replace(/^http:/, "https:");
};

async function recoverTvdbIdViaImdb(imdbId, contentType, config, currentTvdbId) {
  if (!imdbId) return null;
  try {
    const results = await tvdb.findByImdbId(imdbId, config);
    const recovered = tvdb.tvdbIdFromRemoteIdResults(results, contentType);
    if (recovered && String(recovered) !== String(currentTvdbId)) return String(recovered);
  } catch (e) {
    logger.warn(`[Meta] TVDB recovery by IMDb ${imdbId} failed: ${e.message}`);
  }
  return null;
}

const COUNTRY_TIMEZONES = {
  us: 'America/New_York', usa: 'America/New_York',
  gb: 'Europe/London', gbr: 'Europe/London', uk: 'Europe/London',
  jp: 'Asia/Tokyo', jpn: 'Asia/Tokyo',
  kr: 'Asia/Seoul', kor: 'Asia/Seoul',
  cn: 'Asia/Shanghai', chn: 'Asia/Shanghai',
  tw: 'Asia/Taipei', twn: 'Asia/Taipei',
  hk: 'Asia/Hong_Kong', hkg: 'Asia/Hong_Kong',
  ca: 'America/Toronto', can: 'America/Toronto',
  mx: 'America/Mexico_City', mex: 'America/Mexico_City',
  br: 'America/Sao_Paulo', bra: 'America/Sao_Paulo',
  ar: 'America/Argentina/Buenos_Aires', arg: 'America/Argentina/Buenos_Aires',
  au: 'Australia/Sydney', aus: 'Australia/Sydney',
  nz: 'Pacific/Auckland', nzl: 'Pacific/Auckland',
  de: 'Europe/Berlin', deu: 'Europe/Berlin', ger: 'Europe/Berlin',
  fr: 'Europe/Paris', fra: 'Europe/Paris',
  es: 'Europe/Madrid', esp: 'Europe/Madrid',
  it: 'Europe/Rome', ita: 'Europe/Rome',
  nl: 'Europe/Amsterdam', nld: 'Europe/Amsterdam',
  se: 'Europe/Stockholm', swe: 'Europe/Stockholm',
  no: 'Europe/Oslo', nor: 'Europe/Oslo',
  dk: 'Europe/Copenhagen', dnk: 'Europe/Copenhagen',
  fi: 'Europe/Helsinki', fin: 'Europe/Helsinki',
  ru: 'Europe/Moscow', rus: 'Europe/Moscow',
  in: 'Asia/Kolkata', ind: 'Asia/Kolkata',
  th: 'Asia/Bangkok', tha: 'Asia/Bangkok',
  id: 'Asia/Jakarta', idn: 'Asia/Jakarta',
  ph: 'Asia/Manila', phl: 'Asia/Manila',
  vn: 'Asia/Ho_Chi_Minh', vnm: 'Asia/Ho_Chi_Minh',
  tr: 'Europe/Istanbul', tur: 'Europe/Istanbul',
  za: 'Africa/Johannesburg', zaf: 'Africa/Johannesburg',
  eg: 'Africa/Cairo', egy: 'Africa/Cairo',
  ae: 'Asia/Dubai', are: 'Asia/Dubai',
  il: 'Asia/Jerusalem', isr: 'Asia/Jerusalem',
  ie: 'Europe/Dublin', irl: 'Europe/Dublin',
  pt: 'Europe/Lisbon', prt: 'Europe/Lisbon',
  pl: 'Europe/Warsaw', pol: 'Europe/Warsaw',
  cz: 'Europe/Prague', cze: 'Europe/Prague',
  at: 'Europe/Vienna', aut: 'Europe/Vienna',
  ch: 'Europe/Zurich', che: 'Europe/Zurich',
  be: 'Europe/Brussels', bel: 'Europe/Brussels',
  gr: 'Europe/Athens', grc: 'Europe/Athens',
  ro: 'Europe/Bucharest', rou: 'Europe/Bucharest',
  hu: 'Europe/Budapest', hun: 'Europe/Budapest',
};

const resolveCountryTimezone = (country) => {
  if (!country) return null;
  const key = String(country).trim().toLowerCase();
  return COUNTRY_TIMEZONES[key] || null;
};

const parseAirsTime = (airsTime) => {
  if (!airsTime || typeof airsTime !== 'string') return null;
  const trimmed = airsTime.trim();
  const m12 = trimmed.match(/^(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)$/i);
  if (m12) {
    let h = Number(m12[1]);
    const m = Number(m12[2]);
    const isPm = /p/i.test(m12[3]);
    if (h === 12) h = 0;
    if (isPm) h += 12;
    if (h >= 0 && h < 24 && m >= 0 && m < 60) return { hour: h, minute: m };
  }
  const m24 = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (m24) {
    const h = Number(m24[1]);
    const m = Number(m24[2]);
    if (h >= 0 && h < 24 && m >= 0 && m < 60) return { hour: h, minute: m };
  }
  return null;
};

const timezoneOffsetFormatters = new Map();
const TIMEZONE_DAY_MS = 24 * 60 * 60 * 1000;

const getTimezoneOffsetFormatter = (timezone) => {
  let formatter = timezoneOffsetFormatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false
    });
    timezoneOffsetFormatters.set(timezone, formatter);
  }
  return formatter;
};

// `format` is about twice as fast as `formatToParts`, and en-US output is "MM/DD/YYYY, HH:mm:ss".
const TIMEZONE_FORMAT_PATTERN = /^(\d+)\/(\d+)\/(\d+),? (\d+):(\d+):(\d+)$/;

const getTimezoneOffsetMinutes = (utcDate, timezone) => {
  try {
    const formatter = getTimezoneOffsetFormatter(timezone);
    const m = TIMEZONE_FORMAT_PATTERN.exec(formatter.format(utcDate));
    if (!m) return 0;
    const hour = m[4] === '24' ? 0 : Number(m[4]);
    const asUTC = Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2]), hour, Number(m[5]), Number(m[6]));
    return (asUTC - utcDate.getTime()) / 60000;
  } catch {
    return 0;
  }
};

const RESOLVED_LOCAL_TIMESTAMP_LIMIT = 50000;
const resolvedLocalTimestamps = new Map();

const resolveLocalReleaseTimestamp = (localDate, timezone) => {
  const localMs = localDate.getTime();
  if (!Number.isFinite(localMs)) return new Date(localMs);
  const cacheKey = `${timezone}|${localMs}`;
  const cached = resolvedLocalTimestamps.get(cacheKey);
  if (cached !== undefined) return new Date(cached);
  const before = getTimezoneOffsetMinutes(new Date(localMs - TIMEZONE_DAY_MS), timezone);
  const after = getTimezoneOffsetMinutes(new Date(localMs + TIMEZONE_DAY_MS), timezone);
  let resolvedMs;
  if (before === after) {
    resolvedMs = localMs - before * 60000;
  } else {
    const matches = [...new Set([before, after])]
      .map(offset => localMs - offset * 60000)
      .filter(instant => instant + getTimezoneOffsetMinutes(new Date(instant), timezone) * 60000 === localMs);
    // Repeated local times use the first occurrence; a skipped time advances by the gap.
    resolvedMs = matches.length ? Math.min(...matches) : localMs - before * 60000;
  }
  if (resolvedLocalTimestamps.size >= RESOLVED_LOCAL_TIMESTAMP_LIMIT) resolvedLocalTimestamps.clear();
  resolvedLocalTimestamps.set(cacheKey, resolvedMs);
  return new Date(resolvedMs);
};

const getTimeValue = (dateValue) => {
  if (!dateValue) return null;
  const time = dateValue instanceof Date ? dateValue.getTime() : new Date(dateValue).getTime();
  return Number.isFinite(time) ? time : null;
};

const isReleasedBy = (dateValue, nowMs) => {
  const time = getTimeValue(dateValue);
  return time !== null && time <= nowMs;
};

const syncVideoAvailabilityFromReleased = (videos, nowMs = Date.now()) => {
  if (!Array.isArray(videos)) return videos;
  for (const video of videos) {
    if (video && Object.prototype.hasOwnProperty.call(video, 'available')) {
      video.available = isReleasedBy(video.released, nowMs);
    }
  }
  return videos;
};

/**
 * Resolve a release date using the origin timezone and air time (20:00 if absent).
 * Without a known origin timezone, anchor at noon UTC, independent of the viewer.
 *
 * opts: { originCountry?, originTimezone?, airsTime?, defaultHour? }
 */
const resolveReleaseTimestamp = (dateString, opts = {}) => {
  if (!dateString) return null;
  try {
    const dateOnly = String(dateString).split('T')[0].split(' ')[0];
    const parts = dateOnly.split('-').map(Number);
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return null;
    const [year, month, day] = parts;

    const timezone = opts.originTimezone || resolveCountryTimezone(opts.originCountry);
    if (!timezone) {
      return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    }

    const airTime = parseAirsTime(opts.airsTime);
    const hour = airTime ? airTime.hour : (typeof opts.defaultHour === 'number' ? opts.defaultHour : 20);
    const minute = airTime ? airTime.minute : 0;

    const candidate = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
    return resolveLocalReleaseTimestamp(candidate, timezone);
  } catch (error) {
    logger.warn(`Error resolving release timestamp for ${dateString}: ${error.message}`);
    return null;
  }
};

const findArtwork = (artworks, type, lang, config, typeToFind="image") => {
  if (lang === null) {
    return artworks?.find(a => a.type === type && a.language === null)?.[typeToFind]
      || artworks?.find(a => a.type === type)?.[typeToFind];
  }
  
  // If englishArtOnly is enabled, prefer English artwork first
  if (config?.artProviders?.englishArtOnly) {
    return artworks?.find(a => a.type === type && a.language === 'eng')?.[typeToFind]
      || artworks?.find(a => a.type === type)?.[typeToFind];
  }
  // Otherwise use preferred language fallback
  return pickArtwork(artworks, type, tvdbLanguageChain(lang), typeToFind)
    || artworks?.find(a => a.type === type)?.[typeToFind];
};

const pickSeasonPoster = (season, lang, config) => {
  const posters = season?.posters;
  if (!Array.isArray(posters) || posters.length === 0) return season?.image;
  const chain = config?.artProviders?.englishArtOnly ? ['eng'] : tvdbLanguageChain(lang);
  for (const code of chain) {
    const match = posters.find(p => p.language === code);
    if (match) return match.image;
  }
  if (posters.some(p => p.image === season.image)) return season.image;
  return posters.reduce((top, p) => ((p.score ?? 0) > (top.score ?? 0) ? p : top)).image;
};

async function getAnimeArtwork(allIds, config, fallbackPosterUrl, fallbackBackgroundUrl, type) {
  const [background, poster, logo, imdbRatingValue, landscapePosterUrl] = await Promise.all([
    Utils.getAnimeBg({
      tvdbId: allIds?.tvdbId,
      tmdbId: allIds?.tmdbId,
      malId: allIds?.malId,
      imdbId: allIds?.imdbId,
      malPosterUrl: fallbackBackgroundUrl,
      mediaType: type
    }, config),
    Utils.getAnimePoster({
      malId: allIds?.malId,
      imdbId: allIds?.imdbId,
      tvdbId: allIds?.tvdbId,
      tmdbId: allIds?.tmdbId,
      malPosterUrl: fallbackPosterUrl,
      mediaType: type
    }, config),
    Utils.getAnimeLogo({
      malId: allIds?.malId,
      imdbId: allIds?.imdbId,
      tvdbId: allIds?.tvdbId,
      tmdbId: allIds?.tmdbId,
      mediaType: type
    }, config),
    getImdbRating(allIds?.imdbId, type),
    Utils.getAnimeBg({
      tvdbId: allIds?.tvdbId,
      tmdbId: allIds?.tmdbId,
      malId: allIds?.malId,
      imdbId: allIds?.imdbId,
      malPosterUrl: fallbackBackgroundUrl,
      mediaType: type
    }, config, true)
  ]);

  return { background, poster, logo, imdbRatingValue, landscapePosterUrl };
}


const host = process.env.HOST_NAME.startsWith('http')
    ? process.env.HOST_NAME
    : `https://${process.env.HOST_NAME}`;

// --- Main Orchestrator ---
function artPolicyOf(config) {
  return {
    englishArtOnly: !!config.artProviders?.englishArtOnly,
    originalLangFallback: !!config.artProviders?.originalLangFallback,
  };
}

// TMDB and TVDB pick their art by the art language policy, so their URLs are only
// reused under the policy they were picked with. Unpolicied ones predate the record.
function providerArtFitsPolicy(metaProvider, providerArt, config) {
  if (!providerArt.policy) return metaProvider !== 'tmdb' && metaProvider !== 'tvdb';
  const policy = artPolicyOf(config);
  return providerArt.policy.englishArtOnly === policy.englishArtOnly
    && providerArt.policy.originalLangFallback === policy.originalLangFallback;
}

const ALL_ART = ['poster', 'background', 'logo', 'landscapePoster'];

const TMDB_DETAIL_APPENDS = {
  movie: 'videos,credits,external_ids,images,translations,watch/providers,release_dates,keywords',
  series: 'videos,credits,external_ids,images,translations,watch/providers,content_ratings,keywords',
};

function fetchTmdbDetails(kind, tmdbId, language, config) {
  const langCode = language.split('-')[0];
  const languages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
  const params = { id: tmdbId, language, append_to_response: TMDB_DETAIL_APPENDS[kind], include_image_language: languages, include_video_language: languages };
  return kind === 'movie' ? moviedb.movieInfo(params, config) : moviedb.tvInfo(params, config);
}

function tmdbLocalizedText(data, kind, language) {
  const movie = kind === 'movie';
  return {
    name: Utils.processTitleTranslations(data.translations, language, movie ? data.title : data.name, kind, data.original_language, movie ? data.original_title : data.original_name),
    description: Utils.processOverviewTranslations(data.translations, language, data.overview),
  };
}

const NO_PROVIDER_ART = { poster: null, background: null, logo: null, landscape: null };

// The meta provider's own art picked again under this profile's art language policy.
async function providerArtUnderPolicy({ metaProvider, mediaType, ids, originalLanguage, originCountries, wanted }, config) {
  const want = (name) => wanted.includes(name);
  if (metaProvider === 'tmdb' && ids.tmdbId) {
    const batch = mediaType === 'movie' ? Utils.getTmdbMovieArtBatch : Utils.getTmdbSeriesArtBatch;
    const [art = {}, landscape] = await Promise.all([
      want('poster') || want('background') || want('logo') ? batch(ids.tmdbId, config, false, originalLanguage, originCountries) : undefined,
      want('landscapePoster') ? batch(ids.tmdbId, config, true, originalLanguage, originCountries) : null,
    ]);
    return {
      poster: want('poster') ? art.poster : null,
      background: want('background') ? art.background : null,
      logo: want('logo') ? art.logo : null,
      landscape: landscape?.background || null,
    };
  }
  if (metaProvider === 'tvdb' && ids.tvdbId) {
    const get = mediaType === 'movie'
      ? { poster: tvdb.getMoviePoster, background: tvdb.getMovieBackground, logo: tvdb.getMovieLogo }
      : { poster: tvdb.getSeriesPoster, background: tvdb.getSeriesBackground, logo: tvdb.getSeriesLogo };
    const movieBackground = async () => findArtwork((await tvdb.getMovieExtended(ids.tvdbId, config))?.artworks, 15, null, config) || null;
    const [poster, background, logo, landscape] = await Promise.all([
      want('poster') ? get.poster(ids.tvdbId, config) : null,
      want('background') ? (mediaType === 'movie' ? movieBackground() : get.background(ids.tvdbId, config)) : null,
      want('logo') ? get.logo(ids.tvdbId, config) : null,
      want('landscapePoster') ? get.background(ids.tvdbId, config, true) : null,
    ]);
    return { poster, background, logo, landscape };
  }
  return NO_PROVIDER_ART;
}

// The art a builder would have chosen for this configuration. Mirrors the builders' dispatch.
async function resolveArtworkForProfile({ type, ids, metaProvider, providerArt, wanted = ALL_ART }, config) {
  const mediaType = type === 'movie' ? 'movie' : 'series';
  const fits = providerArtFitsPolicy(metaProvider, providerArt, config);
  // Art picked under another policy is picked again under this one, as its build would.
  const repick = !fits && !!providerArt.policy && !!(metaProvider === 'tmdb' ? ids.tmdbId : ids.tvdbId);
  const ownWanted = providerArt.anime ? wanted.filter((name) => name === 'poster' || name === 'background') : wanted;
  const own = fits ? providerArt
    : repick ? await providerArtUnderPolicy({ metaProvider, mediaType, ids, originalLanguage: providerArt.originalLanguage, originCountries: providerArt.originCountries, wanted: ownWanted }, config)
    : NO_PROVIDER_ART;
  if (providerArt.anime) {
    const art = await getAnimeArtwork(ids, config, own.poster, own.background, mediaType);
    return { poster: art.poster, background: art.background, logo: art.logo, landscapePosterUrl: art.landscapePosterUrl };
  }

  const base = { tmdbId: ids.tmdbId, tvdbId: ids.tvdbId, imdbId: ids.imdbId, metaProvider: fits || repick ? metaProvider : null, originalLanguage: providerArt.originalLanguage };
  const get = mediaType === 'movie'
    ? { poster: Utils.getMoviePoster, background: Utils.getMovieBackground, logo: Utils.getMovieLogo }
    : { poster: Utils.getSeriesPoster, background: Utils.getSeriesBackground, logo: Utils.getSeriesLogo };
  const want = (name) => wanted.includes(name);
  const [poster, background, logo, landscapePosterUrl] = await Promise.all([
    want('poster') ? get.poster({ ...base, fallbackPosterUrl: own.poster }, config) : null,
    want('background') ? get.background({ ...base, fallbackBackgroundUrl: own.background }, config) : null,
    want('logo') ? get.logo({ ...base, fallbackLogoUrl: own.logo }, config) : null,
    want('landscapePoster') ? get.background({ ...base, fallbackBackgroundUrl: own.landscape }, config, true) : null,
  ]);
  return { poster, background, logo, landscapePosterUrl };
}

async function getMeta(type, language, stremioId, config = {}, userUUID, includeVideos = true) {
  try {
    // Validate inputs
    if (!stremioId || typeof stremioId !== 'string') {
      logger.error(`[Meta] Invalid stremioId: ${stremioId}`);
      return { meta: null };
    }
    
    // --- Handle custom ID prefixes (e.g., "tun_tt6128300") ---
    const isTraktUpNextId = stremioId.startsWith('tun_');
    if (isTraktUpNextId) {
      stremioId = stremioId.replace(/^tun_/, '');
    }
    const shouldIncludeVideos = !isTraktUpNextId && includeVideos;
    // --- TVDB Collections Meta Handler ---
    logger.debug(`[Meta] Starting process for ${stremioId} (type: ${type}, language: ${language})`);
    const [prefix, sourceId] = stremioId.split(':');
    if (prefix === 'tvdbc') {
      return await handleTvdbCollection(sourceId, language, config, userUUID);
    }
    let meta;
    logger.debug(`[Meta] Processing ${stremioId} (type: ${type})`);

    let isImdbIdAnime = false;
    let detectedAnimeMapping = null;
    if (stremioId.startsWith('tt')) {
        const found = type === 'movie' ? idMapper.filmMappingFor({ imdbId: stremioId }) : idMapper.getMappingByImdbId(stremioId);
        const fribbMapping = idMapper.mappingIsType(found, type) ? found : null;
        isImdbIdAnime = !!fribbMapping;
        detectedAnimeMapping = fribbMapping;
    }

    let isTmdbIdAnime = false;
    if (stremioId.startsWith('tmdb:')) {
        const tmdbId = stremioId.replace('tmdb:', '');
        const fribbMapping = type === 'movie' ? idMapper.filmMappingFor({ tmdbId }) : idMapper.getMappingByTmdbId(tmdbId, type);
        isTmdbIdAnime = !!fribbMapping;
        detectedAnimeMapping = fribbMapping;
    }

    let isTvdbIdAnime = false;
    if (stremioId.startsWith('tvdb:')) {
        const tvdbId = stremioId.replace('tvdb:', '');
        if (type !== 'movie') {
             const found = idMapper.getMappingByTvdbId(tvdbId);
             const fribbMapping = idMapper.mappingIsType(found, type) ? found : null;
             if (fribbMapping) isTvdbIdAnime = true;
             detectedAnimeMapping = fribbMapping;
        }
        else {
            const wikiMap = idMappings.getByTvdbId(tvdbId, 'movie');
            if (wikiMap && wikiMap.imdbId) {
                const traktMapping = idMapper.getTraktAnimeMovieByImdbId(wikiMap.imdbId);
                if (traktMapping) {
                    isTvdbIdAnime = true;
                }
            }
        }
    }

    // Combined Check
    const isAnime = stremioId.startsWith('mal:') ||
                    stremioId.startsWith('kitsu:') ||
                    stremioId.startsWith('anidb:') ||
                    stremioId.startsWith('anilist:') ||
                    (isImdbIdAnime && config.providers?.forceAnimeForDetectedImdb) ||
                    (isTmdbIdAnime && config.providers?.forceAnimeForDetectedImdb) ||
                    (isTvdbIdAnime && config.providers?.forceAnimeForDetectedImdb);
    const finalType = isAnime ? 'anime' : type;
    let preferredProvider;
    if (finalType === 'movie') {
      preferredProvider = config.providers?.movie || 'tmdb';
    } else if (finalType === 'series') {
      preferredProvider = config.providers?.series || 'tvdb';
    } else if (finalType === 'anime') {
      preferredProvider = config.providers?.anime || 'mal';
    }
    const posterProvider = Utils.resolveArtProvider(finalType, 'poster', config);
    const backgroundProvider = Utils.resolveArtProvider(finalType, 'background', config);
    const logoProvider = Utils.resolveArtProvider(finalType, 'logo', config);
    // Helper function to map art providers to their required metadata providers
    const getMetadataProvidersForArtProvider = (artProvider, contentType) => {
      switch (artProvider) {
        case 'fanart':
          // Fanart.tv requires TMDB ID for movies, TVDB ID for series/anime
          return contentType === 'movie' ? ['tmdb', 'imdb'] : ['tvdb'];
        case 'tmdb':
          return ['tmdb'];
        case 'tvdb':
          return ['tvdb'];
        case 'imdb':
          return ['imdb'];
        case 'tvmaze':
          return ['tvmaze'];
        default:
          // For unknown art providers, return empty array
          return [];
      }
    };

    const targetProviders = new Set();
    targetProviders.add(preferredProvider);
    
    // Add metadata providers needed for art providers
    const artProviders = [posterProvider, backgroundProvider, logoProvider];
    for (const artProvider of artProviders) {
      if (artProvider !== preferredProvider) {
        const requiredProviders = getMetadataProvidersForArtProvider(artProvider, type);
        for (const provider of requiredProviders) {
            targetProviders.add(provider);
        }
      }
    }
    
    if(!targetProviders.has('imdb')) {
      targetProviders.add('imdb');
    }
    if(preferredProvider === 'tvmaze' && config.ageRating.toLowerCase() !== 'none' && !targetProviders.has('tmdb')) {
      targetProviders.add('tmdb');
    }
    if(!targetProviders.has(preferredProvider)) {
      targetProviders.add(preferredProvider);
    }
    logger.debug(`[Meta] Target providers: ${Array.from(targetProviders)}`);
    const prefetchedAnimeIds = {};
    if (isAnime && type === 'series' && detectedAnimeMapping) {
      if (detectedAnimeMapping.mal_id) prefetchedAnimeIds.malId = detectedAnimeMapping.mal_id;
      if (detectedAnimeMapping.kitsu_id) prefetchedAnimeIds.kitsuId = detectedAnimeMapping.kitsu_id;
      if (detectedAnimeMapping.anidb_id) prefetchedAnimeIds.anidbId = detectedAnimeMapping.anidb_id;
      if (detectedAnimeMapping.anilist_id) prefetchedAnimeIds.anilistId = detectedAnimeMapping.anilist_id;
    }
    const allIds =  await resolveAllIds(stremioId, type, config, prefetchedAnimeIds, Array.from(targetProviders));
    if (type !== 'movie') config = withEpisodeOrder(config, allIds?.tvdbId);
    switch (finalType) {
      case 'movie':
        meta = await getMovieMeta(stremioId, preferredProvider, language, config, userUUID, allIds);
        break;
      case 'series':
        meta = await getSeriesMeta(preferredProvider, stremioId, language, config, userUUID, allIds, shouldIncludeVideos);
        break;
      case 'anime':
        meta = await getAnimeMeta(config.providers?.anime, stremioId, language, config, userUUID, allIds, type, isAnime, shouldIncludeVideos);
        break;
    }

    // Check if meta was successfully retrieved
    if (!meta) {
      logger.debug(`[Meta] No metadata found for ${stremioId}`);
      return { meta: null };
    }

    if(isTraktUpNextId) {
      // Legacy support for external Trakt Up Next addon (tun_ prefix)
      if(meta.id && meta.id.startsWith('tt')) {
        meta.id = `tun_${meta.id}`;
      }
    }
    return { meta };
  } catch (error) {
    logger.error(`Failed to get meta for ${type} with ID ${stremioId}:`, error);
    return { meta: null };
  }
}

// Extracted TVDB collection handler
async function handleTvdbCollection(collectionId, language, config, userUUID) {
  return await cacheWrapMeta(
    userUUID || '',
    `tvdbc:${collectionId}`,
    async () => {
      const details = await tvdb.getCollectionDetails(collectionId, config);
      if (!details || !Array.isArray(details.entities)) return { meta: null };

      const langCode3 = await to3LetterCode(language, config);

      // Walk the language chain rather than dropping straight to English
      let translation = null;
      for (const code of tvdbLanguageChain(langCode3)) {
        translation = await tvdb.getCollectionTranslations(collectionId, code, config);
        if (translation?.name) break;
      }

      const name = translation?.name || details.name;
      const overview = translation?.overview || details.overview;
      const poster = details.image 
        ? (details.image.startsWith('http') ? details.image : `${TVDB_IMAGE_BASE}${details.image}`)
        : undefined;
      let genres = (details.tags || []).filter(t => t.tagName === "Genre").map(t => t.name);

      const movieEntities = details.entities.filter(e => e.movieId);
      const seriesEntities = []; // Filter out series - collections are movies only

      // Process entities in parallel
      const { videos, links, background, genreSet } = await processCollectionEntities(
        movieEntities, 
        seriesEntities, 
        langCode3, 
        config, 
        userUUID,
        language  // Pass language for episode fetching
      );

      // Fallback genres from items
      if (!genres.length && genreSet.size) {
        genres = Array.from(genreSet);
      }

      // Add genre links
      if (genres.length) {
        const genreType = 'movie'; 
        const genreLinks = Utils.parseGenreLink(genres.map(name => ({ name })), genreType, userUUID, true);
        const seen = new Set();
        for (const link of genreLinks) {
          const key = `${link.name}|${link.category}|${link.url}`;
          if (!seen.has(key)) {
            links.push(link);
            seen.add(key);
          }
        }
      }

      return {
        meta: {
          id: `tvdbc:${collectionId}`,
          type: 'movie', 
          name,
          description: Utils.addMetaProviderAttribution(overview, 'TVDB', config),
          poster,
          background,
          genres: genres.length > 0 ? genres : [],
          videos,
          shouldIncludeVideos: true,
          links: links.length > 0 ? links : []
        }
      };
    },
    12 * 60 * 60,
    { config },
    'movie'
  );
}

async function processCollectionEntities(movieEntities, seriesEntities, langCode3, config, userUUID, language) {
  const videos = [];
  const links = [];
  const genreSet = new Set();
  let background = undefined;
  let movieEpisodeNum = 1;

  // Process all movies/series in parallel batches
  if (movieEntities.length && !seriesEntities.length) {
    // All movies
    const movieResults = await Promise.allSettled(
      movieEntities.map(entity => processMovieEntity(entity, langCode3, config))
    );

    for (const result of movieResults) {
      if (result.status === 'fulfilled' && result.value) {
        const { video, genres } = result.value;
        if (video) {
          video.episode = movieEpisodeNum++;
          videos.push(video);
        }
        genres.forEach(g => genreSet.add(g));
      }
    }

    // Get background from first movie
    if (movieEntities[0]) {
      background = await tvdb.getMovieBackground(movieEntities[0].movieId, config).catch(() => undefined);
    }
  } else if (!movieEntities.length && seriesEntities.length) {
    // All series: first as videos, rest as links
    const [firstSeries, ...otherSeries] = seriesEntities;
    
    if (firstSeries) {
      const [seriesData, episodesData] = await Promise.all([
        tvdb.getSeriesExtended(firstSeries.seriesId, config),
        tvdb.getSeriesEpisodes(firstSeries.seriesId, language, config.tvdbSeasonType, config)
      ]);

      if (seriesData) {
        collectGenresFromItems([seriesData]).forEach(g => genreSet.add(g));
        background = await tvdb.getSeriesBackground(firstSeries.seriesId, config).catch(() => undefined);

        const allIds = await resolveAllIds(`tvdb:${firstSeries.seriesId}`, 'series', config);
        const episodes = episodesData?.episodes || [];
        const nowMs = Date.now();

        for (const ep of episodes) {
          const releasedAt = ep.aired
            ? resolveReleaseTimestamp(ep.aired, { originCountry: seriesData.originalCountry, airsTime: seriesData.airsTime })
            : null;
          videos.push({
            id: `${allIds?.imdbId || `tvdb:${firstSeries.seriesId}`}:${ep.seasonNumber}:${ep.number}`,
            title: ep.name || `Episode ${ep.episode_number}`,
            season: ep.seasonNumber,
            episode: ep.number,
            overview: ep.overview,
            thumbnail: ep.image ? (ep.image.startsWith('http') ? ep.image : `${TVDB_IMAGE_BASE}${ep.image}`) : `${host}/missing_thumbnail.png`,
            released: releasedAt ? releasedAt.toISOString() : null,
            available: isReleasedBy(releasedAt, nowMs)
          });
        }
      }
    }

    // Process other series as links in parallel
    const seriesLinkResults = await Promise.allSettled(
      otherSeries.map(entity => processSeriesLink(entity, langCode3, config, genreSet))
    );

    for (const result of seriesLinkResults) {
      if (result.status === 'fulfilled' && result.value) {
        links.push(result.value);
      }
    }
  } else if (movieEntities.length && seriesEntities.length) {
    // Mixed: movies as videos, series as links
    const [movieResults, seriesResults] = await Promise.all([
      Promise.allSettled(movieEntities.map(e => processMovieEntity(e, langCode3, config))),
      Promise.allSettled(seriesEntities.map(e => processSeriesLink(e, langCode3, config, genreSet)))
    ]);

    for (const result of movieResults) {
      if (result.status === 'fulfilled' && result.value) {
        const { video, genres } = result.value;
        if (video) {
          video.episode = movieEpisodeNum++;
          videos.push(video);
        }
        genres.forEach(g => genreSet.add(g));
      }
    }

    for (const result of seriesResults) {
      if (result.status === 'fulfilled' && result.value) {
        links.push(result.value);
      }
    }

    if (movieEntities[0]) {
      background = await tvdb.getMovieBackground(movieEntities[0].movieId, config).catch(() => undefined);
    }
  }

  return { videos, links: links.filter(Boolean), background, genreSet };
}

// Helper to process a single movie entity
async function processMovieEntity(entity, langCode3, config) {
  const movie = await tvdb.getMovieExtended(entity.movieId, config);
  if (!movie) return null;

  const allIds = await resolveAllIds(`tvdb:${entity.movieId}`, 'movie', config, {}, ['imdb']);

  const nameTranslations = movie.translations?.nameTranslations || [];
  const translatedName = pickTranslation(nameTranslations, tvdbLanguageChain(langCode3), 'name')
             || movie.name;
  const overviewTranslations = movie.translations?.overviewTranslations || [];
  const translatedOverview = pickTranslation(overviewTranslations, tvdbLanguageChain(langCode3), 'overview')
    || movie.overview;

    const tvdbPosterUrl = findArtwork(movie.artworks, 14, langCode3, config, 'thumbnail') || findArtwork(movie.artworks, 14, langCode3, config, 'image') || `${host}/missing_thumbnail.png`;
  const releasedAt = movie.first_release?.Date
    ? resolveReleaseTimestamp(movie.first_release.Date, { originCountry: movie.originalCountry })
    : null;
  const nowMs = Date.now();
  return {
    video: {
      id: allIds?.imdbId || `tvdb:${entity.movieId}`,
      title: translatedName,
      season: 1,
      episode: 0, // Will be set by caller
      overview: translatedOverview,
      thumbnail: tvdbPosterUrl,
      released: releasedAt ? releasedAt.toISOString() : null,
      available: isReleasedBy(releasedAt, nowMs)
    },
    genres: movie.genres?.map(g => g.name) || []
  };
}

// Helper to process a series link
async function processSeriesLink(entity, langCode3, config, genreSet) {
  const series = await tvdb.getSeriesExtended(entity.seriesId, config);
  if (!series) return null;

  collectGenresFromItems([series]).forEach(g => genreSet.add(g));

  const nameTranslations = series.translations?.nameTranslations || [];
  const translatedName = pickTranslation(nameTranslations, tvdbLanguageChain(langCode3), 'name')
    || series.name;

  const allIds = await resolveAllIds(`tvdb:${entity.seriesId}`, 'series', config, {}, ['imdb']);
  let stremioId = `tvdb:${entity.seriesId}`;
  if(allIds.imdbId) {
    stremioId = allIds.imdbId;
  }

  return {
    name: translatedName || `Series ${entity.seriesId}`,
    url: `stremio:///detail/series/${stremioId}`,
    category: "SeriesCollection"
  };
}

function collectGenresFromItems(items) {
  const genreSet = new Set();
  for (const item of items) {
    if (item?.genres) {
      for (const g of item.genres) {
        if (g?.name) genreSet.add(g.name);
      }
    }
  }
  return genreSet;
}

// --- Movie Worker ---
async function getMovieMeta(stremioId, preferredProvider, language, config, userUUID, allIds) {
  logger.debug(`[MovieMeta] Starting process for ${stremioId}. Preferred: ${preferredProvider}`);
  
  // Try preferred provider first
  if (preferredProvider === 'tvdb' && allIds?.tvdbId) {
    try {
      const movieData = await tvdb.getMovieExtended(allIds.tvdbId, config);
      if (movieData) {
        return await buildTvdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds });
      } else {
        logger.warn(`[MovieMeta] TVDB returned null data for ${allIds.tvdbId}`);
      }
    } catch (e) {
      logger.warn(`[MovieMeta] Preferred provider 'tvdb' failed for ${stremioId}: ${e.message}`);
    }
  }

  if (allIds?.imdbId && preferredProvider === 'imdb') {
    try {
      const imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'movie');
      if (imdbData) {
        return await buildImdbMovieResponse(stremioId, imdbData, { allIds }, config);
      } else {
        logger.warn(`[MovieMeta] IMDB returned null data for ${allIds.imdbId}`);
      }
    } catch (e) {
      logger.warn(`[MovieMeta] Preferred provider 'imdb' failed for ${stremioId}: ${e.message}`);
    }
  }

  // Try TMDB as fallback
  if (allIds?.tmdbId) {
    try {
      const movieData = await fetchTmdbDetails('movie', allIds.tmdbId, language, config);
      
      if (movieData) {
        return await buildTmdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds });
      } else {
        logger.warn(`[MovieMeta] TMDB returned null data for ${allIds.tmdbId}`);
      }
    } catch (e) {
      logger.warn(`[MovieMeta] TMDB fallback failed for ${stremioId}: ${e.message}`);
    }
  }

  // Try provider from stremioId
  const [provider, id] = stremioId.startsWith('tt') ? ['imdb', stremioId] : stremioId.split(':');
  
  if (provider === 'tvdb' && id) {
    try {
      const movieData = await tvdb.getMovieExtended(id, config);
      if (movieData) {
        return await buildTvdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds });
      } else {
        logger.warn(`[MovieMeta] TVDB by ID returned null data for ${id}`);
      }
    } catch (e) {
      logger.warn(`[MovieMeta] TVDB by ID failed: ${e.message}`);
    }
  } else if (provider === 'imdb' && id) {
    try {
      const movieData = await imdb.getMetaFromImdb(id, 'movie');
      if (movieData) {
        return await buildImdbMovieResponse(stremioId, movieData, { allIds }, config);
      } else {
        logger.warn(`[MovieMeta] IMDB by ID returned null data for ${id}`);
      }
    } catch (e) {
      logger.warn(`[MovieMeta] IMDB by ID failed: ${e.message}`);
    }
  }
  
  return null;
}

async function cinemetaForEpisodelessTvdbSeries(seriesData, episodes, allIds, includeVideos, language, config) {
  if (seriesData.firstAired || !allIds?.imdbId) return null;
  const tvdbEpisodes = includeVideos
    ? episodes
    : await tvdb.getSeriesEpisodes(allIds.tvdbId, language, config.tvdbSeasonType, config);
  if (tvdbEpisodes?.episodes?.length) return null;
  const imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'series');
  if (!imdbData?.videos?.length) return null;
  logger.info(`[SeriesMeta] TVDB ${allIds.tvdbId} has no episodes; using Cinemeta ${allIds.imdbId} (${imdbData.videos.length} videos).`);
  return imdbData;
}

async function getSeriesMeta(preferredProvider, stremioId, language, config, userUUID, allIds, includeVideos) {
  logger.debug(`[SeriesMeta] Starting process for ${stremioId}. Preferred: ${preferredProvider}`);

  let degraded = false;

  // Try preferred provider
  if (preferredProvider === 'tmdb' && allIds?.tmdbId) {
    try {
      const seriesData = await fetchTmdbDetails('series', allIds.tmdbId, language, config);
      
      if (seriesData) {
        return _markDegraded(await buildTmdbSeriesResponse(stremioId, seriesData, language, config, userUUID, { allIds }, false, includeVideos), degraded);
      } else {
        logger.warn(`[SeriesMeta] TMDB returned null data for ${allIds.tmdbId}`);
      }
    } catch (e) {
      const errorLine = e.stack?.split('\n')[1]?.trim() || 'unknown';
      logger.warn(`[SeriesMeta] TMDB failed: ${e.message}`);
      logger.warn(`[SeriesMeta] TMDB error at: ${errorLine}`);
      logger.warn(`[SeriesMeta] TMDB full stack trace:`, e.stack);
      degraded = true;
    }
  }

  if (allIds?.imdbId && preferredProvider === 'imdb') {
    try {
      const imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'series');
      if (imdbData) {
        return _markDegraded(await buildImdbSeriesResponse(stremioId, imdbData, { allIds }, config), degraded);
      } else {
        logger.warn(`[SeriesMeta] IMDB returned null data for ${allIds.imdbId}`);
      }
    } catch (e) {
      logger.warn(`[SeriesMeta] IMDB failed: ${e.message}`);
      degraded = true;
    }
  }

  if (preferredProvider === 'tvmaze' && allIds?.tvmazeId) {
    try {
      const [seriesData, episodes] = await Promise.all([
        tvmaze.getShowDetails(allIds.tvmazeId),
        includeVideos ? tvmaze.getShowEpisodes(allIds.tvmazeId) : null
      ]);
      
      if (seriesData) {
        return _markDegraded(await buildSeriesResponseFromTvmaze(stremioId, seriesData, episodes, language, config, userUUID, { allIds }, false, includeVideos), degraded);
      } else {
        logger.warn(`[SeriesMeta] TVmaze returned null data for ${allIds.tvmazeId}`);
      }
    } catch (e) {
      logger.warn(`[SeriesMeta] TVmaze failed: ${e.message}`);
      degraded = true;
    }
  }

  // Try TVDB as fallback
  if (allIds?.tvdbId) {
    try {
      let [seriesData, episodes] = await Promise.all([
        tvdb.getSeriesExtended(allIds.tvdbId, config),
        includeVideos ? tvdb.getSeriesEpisodes(allIds.tvdbId, language, config.tvdbSeasonType, config) : null
      ]);

      if (!seriesData && allIds?.imdbId) {
        const recoveredId = await recoverTvdbIdViaImdb(allIds.imdbId, 'series', config, allIds.tvdbId);
        if (recoveredId) {
          logger.warn(`[SeriesMeta] TVDB id ${allIds.tvdbId} returned no data for ${stremioId}; recovered ${recoveredId} via IMDb ${allIds.imdbId}.`);
          allIds.tvdbId = recoveredId;
          [seriesData, episodes] = await Promise.all([
            tvdb.getSeriesExtended(recoveredId, config),
            includeVideos ? tvdb.getSeriesEpisodes(recoveredId, language, config.tvdbSeasonType, config) : null
          ]);
        }
      }

      // Check if we got valid data
      if (seriesData) {
        const cinemetaData = await cinemetaForEpisodelessTvdbSeries(seriesData, episodes, allIds, includeVideos, language, config);
        if (cinemetaData) {
          return _markDegraded(await buildImdbSeriesResponse(stremioId, cinemetaData, { allIds }, config), degraded);
        }
        return _markDegraded(await buildTvdbSeriesResponse(stremioId, seriesData, episodes, language, config, userUUID, { allIds }, false, includeVideos), degraded);
      } else {
        logger.debug(`[SeriesMeta] TVDB returned null data for ${allIds.tvdbId} (expected when content doesn't exist on TVDB)`);
      }
    } catch (e) {
      logger.warn(`[SeriesMeta] TVDB fallback failed: ${e.message}`);
      degraded = true;
    }
  }

  // Try provider from stremioId
  const [provider, id] = stremioId.startsWith('tt') ? ['imdb', stremioId] : stremioId.split(':');
  
  if (provider === 'tmdb' && id) {
    try {
      const langCode = language.split('-')[0];
      const imageLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
      const videoLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
      const seriesData = await moviedb.tvInfo({ 
        id, 
        language, 
        append_to_response: "videos,credits,external_ids,images,translations,watch/providers,keywords", 
        include_image_language: imageLanguages,
        include_video_language: videoLanguages
      }, config);
      
      if (seriesData) {
        return _markDegraded(await buildTmdbSeriesResponse(stremioId, seriesData, language, config, userUUID, { allIds }, false, includeVideos), degraded);
      } else {
        logger.warn(`[SeriesMeta] TMDB by ID returned null data for ${id}`);
      }
    } catch (e) {
      const errorLine = e.stack?.split('\n')[1]?.trim() || 'unknown';
      logger.warn(`[SeriesMeta] TMDB by ID failed: ${e.message}`);
      logger.warn(`[SeriesMeta] TMDB by ID error at: ${errorLine}`);
      logger.warn(`[SeriesMeta] TMDB by ID full stack trace:`, e.stack);
      degraded = true;
    }
  } else if (provider === 'imdb' && id) {
    try {
      const seriesData = await imdb.getMetaFromImdb(id, 'series');
      if (seriesData) {
        return _markDegraded(await buildImdbSeriesResponse(stremioId, seriesData, { allIds }, config), degraded);
      } else {
        logger.warn(`[SeriesMeta] IMDB by ID returned null data for ${id}`);
      }
    } catch (e) {
      logger.warn(`[SeriesMeta] IMDB by ID failed: ${e.message}`);
      degraded = true;
    }
  } else if (provider === 'tvmaze' && id) {
    try {
      const [seriesData, episodes] = await Promise.all([
        tvmaze.getShowDetails(id),
        includeVideos ? tvmaze.getShowEpisodes(id) : null
      ]);
      
      if (seriesData) {
        return _markDegraded(await buildSeriesResponseFromTvmaze(stremioId, seriesData, episodes, language, config, userUUID, { allIds }, false, includeVideos), degraded);
      } else {
        logger.warn(`[SeriesMeta] TVmaze by ID returned null data for ${id}`);
      }
    } catch (e) {
      logger.warn(`[SeriesMeta] TVmaze by ID failed: ${e.message}`);
      degraded = true;
    }
  }

  return null;
}

// --- Anime worker ---

async function getAnimeMeta(preferredProvider, stremioId, language, config, userUUID, allIds, type, isAnime, includeVideos) {
  logger.debug(`[AnimeMeta] Starting process for ${stremioId}. Preferred: ${preferredProvider}`);

  if (type === 'movie') {
    logger.debug(`[AnimeMeta] Processing movie ${stremioId} with allIds: ${JSON.stringify(allIds)}`);
    if (allIds?.malId) {
      allIds.imdbId = idMapper.getTraktAnimeMovieByMalId(allIds.malId)?.externals.imdb;
      allIds.tmdbId = idMapper.getTraktAnimeMovieByMalId(allIds.malId)?.externals.tmdb || allIds.tmdbId;
      allIds.tvdbId = (idMappings.getByImdbId(allIds.imdbId, 'movie'))?.tvdbId || null;
    }
  }

  // --- Preferred Provider Logic ---
  let degraded = false;
  try {
    if (preferredProvider && preferredProvider !== 'kitsu' && preferredProvider !== 'mal') {
      logger.debug(`[AnimeMeta] Attempting preferred provider '${preferredProvider}' for ${stremioId}.`);
      if (preferredProvider === 'tmdb' && allIds?.tmdbId) {
        const langCode = language.split('-')[0];
        const imageLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
        const videoLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
        if (type === 'movie') {
          const movieData = await moviedb.movieInfo({ id: allIds.tmdbId, language, append_to_response: "videos,credits,external_ids,images,translations,watch/providers,keywords", include_image_language: imageLanguages, include_video_language: videoLanguages }, config);
          if (movieData) {
          return await buildTmdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds }, isAnime);
          }
        } else {
          const seriesData = await moviedb.tvInfo({ id: allIds.tmdbId, language, append_to_response: "videos,credits,external_ids,images,translations,watch/providers,keywords", include_image_language: imageLanguages, include_video_language: videoLanguages }, config);
          if (seriesData) {
          return await buildTmdbSeriesResponse(stremioId, seriesData, language, config, userUUID, { allIds }, isAnime, includeVideos);
          }
        }
      }
      if (preferredProvider === 'tvdb' && allIds?.tvdbId) {
        if (type === 'series') {
          let [seriesData, episodes] = await Promise.all([
            tvdb.getSeriesExtended(allIds.tvdbId, config),
            includeVideos ? tvdb.getSeriesEpisodes(allIds.tvdbId, language, config.tvdbSeasonType, config) : null
          ]);
          if (!seriesData && allIds?.imdbId) {
            const recoveredId = await recoverTvdbIdViaImdb(allIds.imdbId, 'series', config, allIds.tvdbId);
            if (recoveredId) {
              logger.warn(`[AnimeMeta] TVDB id ${allIds.tvdbId} returned no data for ${stremioId}; recovered ${recoveredId} via IMDb ${allIds.imdbId}.`);
              allIds.tvdbId = recoveredId;
              [seriesData, episodes] = await Promise.all([
                tvdb.getSeriesExtended(recoveredId, config),
                includeVideos ? tvdb.getSeriesEpisodes(recoveredId, language, config.tvdbSeasonType, config) : null
              ]);
            }
          }
          if (!seriesData) {
            degraded = true;
            if (allIds?.imdbId) {
              logger.warn(`[AnimeMeta] TVDB unavailable for ${stremioId} (tvdb:${allIds.tvdbId}); falling back to IMDB.`);
              let imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'series');
              return _markDegraded(await buildImdbSeriesResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
            }
          } else {
            return await buildTvdbSeriesResponse(stremioId, seriesData, episodes, language, config, userUUID, { allIds }, isAnime, includeVideos);
          }
        } else if (type === 'movie') {
          logger.debug(`[AnimeMeta] Attempting preferred provider TVDB with ID: ${allIds.tvdbId}`);
          let movieData = await tvdb.getMovieExtended(allIds.tvdbId, config);
          if (!movieData && allIds?.imdbId) {
            const recoveredId = await recoverTvdbIdViaImdb(allIds.imdbId, 'movie', config, allIds.tvdbId);
            if (recoveredId) {
              logger.warn(`[AnimeMeta] TVDB id ${allIds.tvdbId} returned no data for ${stremioId}; recovered ${recoveredId} via IMDb ${allIds.imdbId}.`);
              allIds.tvdbId = recoveredId;
              movieData = await tvdb.getMovieExtended(recoveredId, config);
            }
          }
          if (!movieData) {
            degraded = true;
            if (allIds?.imdbId) {
              logger.warn(`[AnimeMeta] TVDB unavailable for ${stremioId} (tvdb:${allIds.tvdbId}); falling back to IMDB.`);
              let imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'movie');
              return _markDegraded(await buildImdbMovieResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
            }
          } else {
            return await buildTvdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds }, isAnime);
          }
        }
      }
      if (preferredProvider === 'tvmaze' && allIds?.tvmazeId) {
        const [seriesData, episodes] = await Promise.all([
          tvmaze.getShowDetails(allIds.tvmazeId),
          includeVideos ? tvmaze.getShowEpisodes(allIds.tvmazeId) : null
        ]);
        return await buildSeriesResponseFromTvmaze(stremioId, seriesData, episodes, language, config, userUUID, { allIds }, isAnime, includeVideos);
      }
      if (preferredProvider === 'imdb' && allIds?.imdbId) {
        if (type === 'series') {
          let imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'series');
          return _markDegraded(await buildImdbSeriesResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
        } else if (type === 'movie') {
          let imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'movie');
          return _markDegraded(await buildImdbMovieResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
        }
      }
      logger.debug(`[AnimeMeta] No ID found for preferred provider '${preferredProvider}'.`);
    }
  } catch (e) {
    logger.warn(`[AnimeMeta] Preferred provider '${preferredProvider}' failed for ${stremioId}. Falling back. Error: ${e.message}`);
    logger.error(`[AnimeMeta] Full error details:`, e);
    degraded = true;
  }

  // --- Fallback / Native Provider Logic ---

  // 1. Try Kitsu (if it's the preferred provider OR as a fallback, but not if MAL was the preferred provider)
  if (allIds?.kitsuId && (preferredProvider !== 'mal' || !jikan.isJikanEnabled())) {
    try {
      logger.debug(`[AnimeMeta] Using provider 'kitsu' for ${stremioId} (Kitsu ID: ${allIds.kitsuId})`);
      const kitsuDetails = await cacheWrapGlobal(
        `kitsu-anime-${allIds.kitsuId}-categories,episodes,mediaRelationships.destination`,
        () => kitsu.getMultipleAnimeDetails([allIds.kitsuId], 'categories,episodes,mediaRelationships.destination'),
        CATALOG_TTL()
      );
      if (!kitsuDetails) {
        throw new Error(`Kitsu returned no details for Kitsu ID ${allIds.kitsuId}.`);
      }
      const details = kitsuDetails.data[0];
      const artwork = await getAnimeArtwork(allIds, config, details.attributes?.posterImage?.original, details.attributes?.coverImage?.original, type);
      const { background, poster, logo, landscapePosterUrl } = artwork;
      let episodes = kitsuDetails.included?.filter(item => item.type === 'episodes') || [];
      let genres = kitsuDetails.included?.filter(item => item.type === 'categories').map(item => item.attributes?.title).filter(Boolean) || [];
      return _markDegraded(await buildKitsuAnimeResponse(stremioId, details, genres, kitsuDetails.included, episodes, config, userUUID, {
        mapping: allIds,
        bestBackgroundUrl: background,
        bestPosterUrl: poster,
        bestLogoUrl: logo,
        bestLandscapePosterUrl: landscapePosterUrl
      }), degraded);
    } catch (kitsuError) {
      logger.warn(`[AnimeMeta] Kitsu provider failed: ${kitsuError.message}`);
      degraded = true;
    }
  }

  // 2. Try MAL (if it's the preferred provider OR as the final fallback)
  if (allIds?.malId && jikan.isJikanEnabled()) {
    try {
      logger.debug(`[AnimeMeta] Using provider 'mal' for ${stremioId}`);
      const [details, characters, episodes] = await Promise.all([
        jikan.getAnimeDetailsCached(allIds.malId),
        includeVideos ? jikan.getAnimeCharactersCached(allIds.malId) : null,
        includeVideos ? jikan.getAnimeEpisodes(allIds.malId) : null,
      ]);
      if (!details) {
        throw new Error(`Jikan returned no core details for MAL ID ${allIds.malId}.`);
      }
      const artwork = await getAnimeArtwork(allIds, config, details.images?.jpg?.large_image_url, details.images?.jpg?.large_image_url, type);
      const { background, poster, logo, landscapePosterUrl } = artwork;
      return _markDegraded(await buildAnimeResponse(stremioId, details, language, characters, episodes, config, userUUID, {
        mapping: allIds,
        bestBackgroundUrl: background,
        bestPosterUrl: poster,
        bestLogoUrl: logo,
        bestLandscapePosterUrl: landscapePosterUrl
      }), degraded);
    } catch (malError) {
      logger.error(`[AnimeMeta] CRITICAL: Final fallback 'mal' also failed for ${stremioId}: ${malError.message}`);
      degraded = true;
    }
  }

  if (preferredProvider !== 'tmdb' && allIds?.tmdbId) {
    try {
      logger.debug(`[AnimeMeta] Falling back to TMDB for ${stremioId} (TMDB ID: ${allIds.tmdbId})`);
      const langCode = language.split('-')[0];
      const imageLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
      const videoLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
      if (type === 'movie') {
        const movieData = await moviedb.movieInfo({ id: allIds.tmdbId, language, append_to_response: "videos,credits,external_ids,images,translations,watch/providers,keywords", include_image_language: imageLanguages, include_video_language: videoLanguages }, config);
        if (movieData) {
          return _markDegraded(await buildTmdbMovieResponse(stremioId, movieData, language, config, userUUID, { allIds }, isAnime), degraded);
        }
      } else {
        const seriesData = await moviedb.tvInfo({ id: allIds.tmdbId, language, append_to_response: "videos,credits,external_ids,images,translations,watch/providers,keywords", include_image_language: imageLanguages, include_video_language: videoLanguages }, config);
        if (seriesData) {
          return _markDegraded(await buildTmdbSeriesResponse(stremioId, seriesData, language, config, userUUID, { allIds }, isAnime, includeVideos), degraded);
        }
      }
    } catch (tmdbError) {
      logger.warn(`[AnimeMeta] TMDB fallback failed for ${stremioId}: ${tmdbError.message}`);
      degraded = true;
    }
  }

  if (preferredProvider !== 'imdb' && allIds?.imdbId) {
    try {
      logger.debug(`[AnimeMeta] Falling back to IMDB for ${stremioId} (IMDB ID: ${allIds.imdbId})`);
      if (type === 'series') {
        const imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'series');
        if (imdbData) {
          return _markDegraded(await buildImdbSeriesResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
        }
      } else if (type === 'movie') {
        const imdbData = await imdb.getMetaFromImdb(allIds.imdbId, 'movie');
        if (imdbData) {
          return _markDegraded(await buildImdbMovieResponse(stremioId, imdbData, { allIds }, config, isAnime), degraded);
        }
      }
    } catch (imdbError) {
      logger.warn(`[AnimeMeta] IMDB fallback failed for ${stremioId}: ${imdbError.message}`);
    }
  }

  return null;
}


// Optimized response builders with shared logic extraction

async function buildImdbSeriesResponse(stremioId, imdbData, enrichmentData = {}, config, isAnime = false) {
  // Guard against null imdbData
  if (!imdbData) {
    logger.error(`[ImdbSeriesMeta] imdbData is null for ${stremioId}`);
    return null;
  }

  const { allIds } = enrichmentData;
  const { tmdbId, tvdbId, imdbId } = allIds || {};
  const { poster: imdbPosterUrl, background: imdbBackgroundUrl, logo: imdbLogoUrl } = imdbData;

  let poster, background, logoUrl;

  const langCode = config.language.split('-')[0];
  const videoLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
  const seriesInfoPromise = tmdbId
    ? moviedb.tvInfo({ id: tmdbId, language: config.language, append_to_response: "content_ratings,videos,keywords", include_video_language: videoLanguages }, config)
    : Promise.resolve(null);

  let seriesData;
  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  // check if stremioId starts with one of the animeIdProviders
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const [artwork, si] = await Promise.all([
      getAnimeArtwork(allIds, config, imdbPosterUrl, imdbBackgroundUrl, 'series'),
      seriesInfoPromise
    ]);
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    seriesData = si;
  } else {
    let si;
    [poster, background, logoUrl, si] = await Promise.all([
      Utils.getSeriesPoster({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackPosterUrl: imdbPosterUrl }, config),
      Utils.getSeriesBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackBackgroundUrl: imdbBackgroundUrl }, config),
      Utils.getSeriesLogo({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackLogoUrl: imdbLogoUrl }, config),
      seriesInfoPromise
    ]);
    seriesData = si;
  }

  const fallbackPosterUrl = poster || `${host}/missing_poster.png`;
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'series', `imdb:${imdbId}`, fallbackPosterUrl, config.language, config);

  const _rawPosterUrl = fallbackPosterUrl;
  // Process credits in place
  processCreditsPhotos(imdbData.credits_cast);
  processCreditsPhotos(imdbData.credits_crew);

  imdbData.poster = posterProxyUrl || `${host}/missing_poster.png`;
  imdbData.background = background;
  imdbData.logo = logoUrl;
  imdbData._rawPosterUrl = _rawPosterUrl;
  imdbData._providerArt = { poster: imdbPosterUrl, background: imdbBackgroundUrl, logo: imdbLogoUrl, anime: isAnime };
  if (imdbData.description) {
    imdbData.description = Utils.addMetaProviderAttribution(imdbData.description, 'IMDB', config);
  }
  if (tmdbId){
    imdbData.app_extras = imdbData.app_extras || {};
    if(seriesData){
      Object.assign(imdbData, tmdbDetails(seriesData));
      imdbData.keywords = moviedb.keywordNamesOf(seriesData);
      const certifications = buildCertificationMap({ tmdbTv: seriesData.content_ratings });
      imdbData.app_extras.certifications = certifications;
      imdbData.app_extras.certification = certifications?.US ?? null;
      if (seriesData.videos) {
        const allTrailers = Utils.parseTrailers(seriesData.videos);
        const filteredTrailers = allTrailers.filter(trailer => trailer.lang === langCode);

        // Intelligent fallback: user language -> English -> all trailers
        const englishTrailers = allTrailers.filter(trailer => trailer.lang === 'en');
        const finalTrailers = filteredTrailers.length > 0 ? filteredTrailers : (englishTrailers.length > 0 ? englishTrailers : allTrailers);

        imdbData.trailers = finalTrailers;
      }
    }
  }

  Object.assign(imdbData, stampIds(allIds));
  imdbData._metaProvider = 'imdb';
  return imdbData;
}

async function buildImdbMovieResponse(stremioId, imdbData, enrichmentData = {}, config, isAnime = false) {
  // Guard against null imdbData
  if (!imdbData) {
    logger.error(`[ImdbMovieMeta] imdbData is null for ${stremioId}`);
    return null;
  }

  const { allIds } = enrichmentData;
  const { tmdbId, tvdbId, imdbId } = allIds || {};
  const { poster: imdbPosterUrl, background: imdbBackgroundUrl, logo: imdbLogoUrl } = imdbData;

  let poster, background, logoUrl;

  const langCode = config.language.split('-')[0];
  const videoLanguages = Array.from(new Set([langCode, 'en', 'null'])).join(',');
  const movieInfoPromise = tmdbId
    ? moviedb.movieInfo({ id: tmdbId, language: config.language, append_to_response: "release_dates,videos,keywords", include_video_language: videoLanguages }, config)
    : Promise.resolve(null);

  let movieData;
  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  // check if stremioId starts with one of the animeIdProviders
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const [artwork, mi] = await Promise.all([
      getAnimeArtwork(allIds, config, imdbPosterUrl, imdbBackgroundUrl, 'movie'),
      movieInfoPromise
    ]);
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    movieData = mi;
  } else {
    let mi;
    [poster, background, logoUrl, mi] = await Promise.all([
      Utils.getMoviePoster({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackPosterUrl: imdbPosterUrl }, config),
      Utils.getMovieBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackBackgroundUrl: imdbBackgroundUrl }, config),
      Utils.getMovieLogo({ tmdbId, tvdbId, imdbId, metaProvider: 'imdb', fallbackLogoUrl: imdbLogoUrl }, config),
      movieInfoPromise
    ]);
    movieData = mi;
  }

  const _rawPosterUrl = poster || `${host}/missing_poster.png`;
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'movie', `imdb:${imdbId}`, poster, config.language, config);

  processCreditsPhotos(imdbData.credits_cast);
  processCreditsPhotos(imdbData.credits_crew);

  imdbData.poster = posterProxyUrl || `${host}/missing_poster.png`;
  imdbData.background = background;
  imdbData.logo = logoUrl;
  imdbData._rawPosterUrl = _rawPosterUrl;
  imdbData._providerArt = { poster: imdbPosterUrl, background: imdbBackgroundUrl, logo: imdbLogoUrl, anime: isAnime };
  if (imdbData.description) {
    imdbData.description = Utils.addMetaProviderAttribution(imdbData.description, 'IMDB', config);
  }
  if (tmdbId){
    if (movieData) {
    Object.assign(imdbData, tmdbDetails(movieData));
    imdbData.keywords = moviedb.keywordNamesOf(movieData);
    imdbData.app_extras = imdbData.app_extras || {};
    imdbData.released = movieData.release_date ? resolveReleaseTimestamp(movieData.release_date, { originCountry: movieData.production_countries?.[0]?.iso_3166_1 }) : null;
    imdbData.app_extras.releaseDates = movieData.release_dates;
    const certifications = buildCertificationMap({ tmdbMovie: movieData.release_dates });
    imdbData.app_extras.certifications = certifications;
    imdbData.app_extras.certification = certifications?.US ?? null;
    if (movieData.videos) {
      const allTrailers = Utils.parseTrailers(movieData.videos);
      const filteredTrailers = allTrailers.filter(trailer => trailer.lang === langCode);

      const englishTrailers = allTrailers.filter(trailer => trailer.lang === 'en');
      const finalTrailers = filteredTrailers.length > 0 ? filteredTrailers : (englishTrailers.length > 0 ? englishTrailers : allTrailers);

      imdbData.trailers = finalTrailers;
      }
    }
  }

  Object.assign(imdbData, stampIds(allIds));
  imdbData._metaProvider = 'imdb';
  return imdbData;
}

// Helper to process credits photos in place
function processCreditsPhotos(credits) {
  if (!Array.isArray(credits)) return;
  
  for (const person of credits) {
    if (person.profile_path && !person.profile_path.startsWith('http')) {
      person.profile_path = `https://image.tmdb.org/t/p/w276_and_h350_face${person.profile_path}`;
    }
  }
}

function shouldForceLatinTmdbCast(config) {
  if (!config?.tmdb?.forceLatinCastNames) return false;
  const lang = (config.language || 'en-US').toLowerCase();
  return !lang.startsWith('en');
}

async function ensureLatinTmdbCredits(mediaType, tmdbId, existingCredits, config) {
  if (!shouldForceLatinTmdbCast(config) || !tmdbId) {
    return existingCredits;
  }

  try {
    const englishCredits = mediaType === 'movie'
      ? await moviedb.movieCredits({ id: tmdbId, language: 'en-US' }, config)
      : await moviedb.tvCredits({ id: tmdbId, language: 'en-US' }, config);

    if (englishCredits && (Array.isArray(englishCredits.cast) || Array.isArray(englishCredits.crew))) {
      processCreditsPhotos(englishCredits.cast);
      processCreditsPhotos(englishCredits.crew);
      return englishCredits;
    }
  } catch (error) {
    logger.warn(`[TMDB] Failed to fetch English credits for ${mediaType} ${tmdbId}: ${error.message}`);
  }

  return existingCredits;
}

async function buildTmdbMovieResponse(stremioId, movieData, language, config, userUUID, enrichmentData = {}, isAnime = false) {
  const { allIds } = enrichmentData;
  const { id: tmdbId, title, external_ids, poster_path, backdrop_path, images: rawImages, } = movieData;
  const originalLanguage = movieData.original_language || null;
  const imdbId = allIds?.imdbId;
  const tvdbId = allIds?.tvdbId;
  const castCount = config.castCount;
  const langCode = language.split('-')[0];
  let credits = await ensureLatinTmdbCredits('movie', tmdbId, movieData.credits, config);
  if (!credits) {
    credits = { cast: [], crew: [] };
  }
  const originCountries = Utils.tmdbOriginCountries(movieData);
  const images = await Utils.mergeTmdbOriginalLanguageImages('movie', tmdbId, rawImages, originalLanguage, langCode, config);
  const selectedPoster = Utils.selectTmdbImageByLang(images?.posters, config, 'iso_639_1', originalLanguage, originCountries);
  const tmdbPosterUrl = selectedPoster?.file_path ? tmdbImageUrl(tmdbPosterSize(), selectedPoster?.file_path) : poster_path ? tmdbImageUrl(tmdbPosterSize(), poster_path) : `${host}/missing_poster.png`;
  const selectedBg = images?.backdrops?.find(b => b.iso_639_1 === 'xx')
    || images?.backdrops?.find(b => b.iso_639_1 === null)
    || images?.backdrops?.find(b => b.iso_639_1 === langCode)
    || images?.backdrops?.[0];
  const selectedLandscapePoster = Utils.selectTmdbImageByLang(images?.backdrops, config, 'iso_639_1', originalLanguage, originCountries);
  const tmdbLandscapePosterUrl = selectedLandscapePoster?.file_path ? tmdbImageUrl(tmdbLandscapeSize(selectedLandscapePoster?.width), selectedLandscapePoster?.file_path) : null;
  const tmdbBackgroundUrl = selectedBg?.file_path ? tmdbImageUrl(tmdbBackdropSize(selectedBg?.width), selectedBg?.file_path) : backdrop_path ? tmdbImageUrl(tmdbBackdropSize(), backdrop_path) : null;
  const selectedLogo = Utils.selectTmdbImageByLang(images?.logos, config, 'iso_639_1', originalLanguage, originCountries);
  let tmdbLogoUrl = selectedLogo?.file_path ? tmdbImageUrl(tmdbLogoSize(selectedLogo?.width), selectedLogo?.file_path) : null;

  let poster, background, logoUrl, imdbRatingValue, landscapePosterUrl;

  if (isAnime) {
    const artwork = await getAnimeArtwork(allIds, config, tmdbPosterUrl, tmdbBackgroundUrl, 'movie');
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    imdbRatingValue = artwork.imdbRatingValue;
    landscapePosterUrl = artwork.landscapePosterUrl;
  } else {
    [poster, background, logoUrl, imdbRatingValue, landscapePosterUrl] = await Promise.all([
      Utils.getMoviePoster({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackPosterUrl: tmdbPosterUrl, originalLanguage }, config),
      Utils.getMovieBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackBackgroundUrl: tmdbBackgroundUrl, originalLanguage }, config),
      Utils.getMovieLogo({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackLogoUrl: tmdbLogoUrl, originalLanguage }, config),
      getImdbRating(imdbId, 'movie'),
      Utils.getMovieBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackBackgroundUrl: tmdbLandscapePosterUrl, originalLanguage }, config, true)
  ]);
  }
  
  const imdbRating = imdbRatingValue || "N/A";
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'movie', `tmdb:${movieData.id}`, poster, language, config);
  const kitsuId = allIds?.kitsuId;
  const idProvider = config.providers?.movie || 'imdb';
  const _rawPosterUrl = poster || `${host}/missing_poster.png`;

  const directorDetails = !credits || !Array.isArray(credits.crew) ? [] : credits.crew.filter((x) => x.job === "Director").map(d => ({
    name: d.name,
    character: d.name,
    photo: d.profile_path ? `https://image.tmdb.org/t/p/w276_and_h350_face${d.profile_path}` : null,
    tmdbId: d.id
  })).filter(d => d.name);

  const writerDetails = !credits || !Array.isArray(credits.crew) ? [] : credits.crew.filter((x) => x.job === "Writer").map(w => ({
    name: w.name,
    character: w.name,
    photo: w.profile_path ? `https://image.tmdb.org/t/p/w276_and_h350_face${w.profile_path}` : null,
    tmdbId: w.id
  })).filter(w => w.name);

  let overview = movieData.overview;
  overview = Utils.processOverviewTranslations(movieData.translations, language, overview);
  const finalTitle = Utils.processTitleTranslations(
    movieData.translations,
    language,
    title,
    'movie',
    movieData.original_language,
    movieData.original_title
  );
  const certifications = buildCertificationMap({ tmdbMovie: movieData.release_dates });
  const certification = certifications?.US ?? null;
  let links = Utils.buildLinks(imdbRating, imdbId, title, 'movie', movieData.genres, credits, language, castCount, userUUID);

  const allTrailers = Utils.parseTrailers(movieData.videos);
  const userLangTrailers = allTrailers.filter(trailer => trailer.lang === langCode);
  const englishTrailers = allTrailers.filter(trailer => trailer.lang === 'en');

  // Prefer user's language, fallback to English, then all available
  const finalTrailers = userLangTrailers.length > 0 ? userLangTrailers : (englishTrailers.length > 0 ? englishTrailers : allTrailers);

  return {
    id: imdbId || stremioId,
    type: 'movie',
    _metaProvider: 'tmdb',
    keywords: moviedb.keywordNamesOf(movieData),
    description: Utils.addMetaProviderAttribution(overview, 'TMDB', config),
    name: finalTitle,
    imdb_id: imdbId,  
    slug: Utils.parseSlug('movie', finalTitle, null, stremioId),
    genres: Utils.parseGenres(movieData.genres),
    director: Utils.parseDirector(credits),
    writer: Utils.parseWriter(credits),
    year: movieData.release_date ? movieData.release_date.substring(0, 4) : "",
    released: movieData.release_date ? resolveReleaseTimestamp(movieData.release_date, { originCountry: movieData.production_countries?.[0]?.iso_3166_1 }) : null,
    releaseInfo: movieData.release_date ? movieData.release_date.substring(0, 4) : "",
    _stability: deriveStabilityStamp('tmdb', movieData, 'movie'),
    _completeness: Utils.classifyTmdbLocalization(movieData, language, 'movie'),
    runtime: Utils.parseRunTime(movieData.runtime),
    country: Utils.parseCoutry(movieData.production_countries),
    imdbRating,
    poster: Utils.isPosterRatingEnabled(config) ? posterProxyUrl : poster,
    _rawPosterUrl: _rawPosterUrl,
    _providerArt: { poster: tmdbPosterUrl, background: tmdbBackgroundUrl, logo: tmdbLogoUrl, landscape: tmdbLandscapePosterUrl, originalLanguage, originCountries, anime: isAnime, policy: artPolicyOf(config) },
    background: background,
    landscapePoster: landscapePosterUrl,
    logo: processLogo(logoUrl),
    trailers: finalTrailers,
    links: links,
    behaviorHints: { defaultVideoId: kitsuId && idProvider === 'kitsu' ? `kitsu:${kitsuId}` : imdbId || stremioId, hasScheduledVideos: false },
    app_extras: { cast: Utils.parseCast(credits), directors: directorDetails, writers: writerDetails, releaseDates: movieData.release_dates, certifications, certification },
    ...tmdbDetails(movieData),
    ...stampIds(allIds),
  };
}


async function buildTmdbSeriesResponse(stremioId, seriesData, language, config, userUUID, enrichmentData = {}, isAnime = false, includeVideos = true) {
  const { id: tmdbId, name, external_ids, poster_path, backdrop_path, videos: trailers, seasons, images: rawImages } = seriesData;
  const originalLanguage = seriesData.original_language || null;
  const { allIds } = enrichmentData;
  const imdbId = allIds?.imdbId;
  const tvdbId = allIds?.tvdbId;
  const kitsuId = allIds?.kitsuId;
  const malId = allIds?.malId;
  let credits = await ensureLatinTmdbCredits('tv', tmdbId, seriesData.credits, config);
  if (!credits) {
    credits = { cast: [], crew: [] };
  }

  let idProvider = config.providers?.anime_id_provider || 'imdb';
  if (idProvider === 'retain') {
    if (stremioId.startsWith('mal:')) idProvider = 'mal';
    else if (stremioId.startsWith('kitsu:')) idProvider = 'kitsu';
    else if (stremioId.startsWith('tt')) idProvider = 'imdb';
    else idProvider = 'imdb';
  }
  const langCode = language.split('-')[0];

  const originCountries = Utils.tmdbOriginCountries(seriesData);
  const images = await Utils.mergeTmdbOriginalLanguageImages('tv', tmdbId, rawImages, originalLanguage, langCode, config);
  const selectedPoster = Utils.selectTmdbImageByLang(images?.posters, config, 'iso_639_1', originalLanguage, originCountries);
  const tmdbPosterUrl = selectedPoster?.file_path ? tmdbImageUrl(tmdbPosterSize(), selectedPoster?.file_path) : poster_path ? tmdbImageUrl(tmdbPosterSize(), poster_path) : `${host}/missing_poster.png`;
  const selectedBg = images?.backdrops?.find(b => b.iso_639_1 === 'xx')
    || images?.backdrops?.find(b => b.iso_639_1 === null)
    || images?.backdrops?.find(b => b.iso_639_1 === langCode)
    || images?.backdrops?.[0];
  const selectedLandscapePoster = Utils.selectTmdbImageByLang(images?.backdrops, config, 'iso_639_1', originalLanguage, originCountries);
  const tmdbLandscapePosterUrl = selectedLandscapePoster?.file_path ? tmdbImageUrl(tmdbLandscapeSize(selectedLandscapePoster?.width), selectedLandscapePoster?.file_path) : null;
  const tmdbBackgroundUrl = selectedBg?.file_path ? tmdbImageUrl(tmdbBackdropSize(selectedBg?.width), selectedBg?.file_path) : backdrop_path ? tmdbImageUrl(tmdbBackdropSize(), backdrop_path) : null;
  const selectedLogo = Utils.selectTmdbImageByLang(images?.logos, config, 'iso_639_1', originalLanguage, originCountries);
  let tmdbLogoUrl = selectedLogo?.file_path ? tmdbImageUrl(tmdbLogoSize(selectedLogo?.width), selectedLogo?.file_path) : null;
  let poster, background, logoUrl, imdbRatingValue, landscapePosterUrl;

  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const artwork = await getAnimeArtwork(allIds, config, tmdbPosterUrl, tmdbBackgroundUrl, 'series');
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    imdbRatingValue = artwork.imdbRatingValue;
    landscapePosterUrl = artwork.landscapePosterUrl;
  } else {
    [poster, background, logoUrl, imdbRatingValue, landscapePosterUrl] = await Promise.all([
      Utils.getSeriesPoster({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackPosterUrl: tmdbPosterUrl, originalLanguage }, config),
      Utils.getSeriesBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackBackgroundUrl: tmdbBackgroundUrl, originalLanguage }, config),
      Utils.getSeriesLogo({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackLogoUrl: tmdbLogoUrl, originalLanguage }, config),
      getImdbRating(imdbId, 'series'),
      Utils.getSeriesBackground({ tmdbId, tvdbId, imdbId, metaProvider: 'tmdb', fallbackBackgroundUrl: tmdbLandscapePosterUrl, originalLanguage }, config, true)
  ]);
  }
  // log arts 
  // logger.debug(`[TmdbSeriesMeta] poster: ${poster}, background: ${background}, logoUrl: ${logoUrl}`);
  
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'series', `tmdb:${tmdbId}`, poster, language, config);
  const imdbRating = imdbRatingValue || "N/A";
  const castCount = config.castCount;
  const _rawPosterUrl = poster || `${host}/missing_poster.png`;

  const directorDetails = !credits || !Array.isArray(credits.crew) ? [] : credits.crew.filter((x) => x.job === "Director").map(d => ({
    name: d.name,
    character: d.name,
    photo: d.profile_path ? `https://image.tmdb.org/t/p/w276_and_h350_face${d.profile_path}` : null,
    tmdbId: d.id
  })).filter(d => d.name);

  const writerDetails = !credits || !Array.isArray(credits.crew) ? [] : credits.crew.filter((x) => x.job === "Writer").map(w => ({
    name: w.name,
    character: w.name,
    photo: w.profile_path ? `https://image.tmdb.org/t/p/w276_and_h350_face${w.profile_path}` : null,
    tmdbId: w.id
  })).filter(w => w.name);
  let videos = [];
  const tmdbSeasons = (seasons || []).filter(season => season.season_number != 0);
  const tmdbSeasonPosters = {};
  tmdbSeasons.forEach(season => {
    if (season.poster_path) tmdbSeasonPosters[season.season_number] = tmdbImageUrl(tmdbPosterSize(), season.poster_path);
  });

  let loadedSeasonDetails = null;
  if(includeVideos) {
    const seasonToKitsuIdMap = new Map();
    const seasonToImdbIdMap = new Map();

    if (kitsuId && idProvider === 'kitsu') {
      const officialSeasons = (seasons || [])
        .filter(season => season.season_number > 0 && season.episode_count > 0)
        .sort((a, b) => a.season_number - b.season_number);

      const kitsuMapPromises = officialSeasons.map(async (season) => {
        const seasonalKitsuId = await idMapper.resolveKitsuIdFromTmdbSeason(tmdbId, season.season_number);
        if (seasonalKitsuId) {
          seasonToKitsuIdMap.set(season.season_number, seasonalKitsuId);
        }
      });
      await Promise.all(kitsuMapPromises);
      logger.debug(`[ID Builder] Built Season-to-Kitsu map for tmdb:${tmdbId}:`, seasonToKitsuIdMap);
    }
    //console.log(`[TmdbSeriesMeta] credits: ${JSON.stringify(credits)}`);

    const cinemetaPromise = imdbId
      ? imdb.getMetaFromImdb(imdbId, 'series', stremioId).catch(error => {
          logger.warn(`[ID Builder] Failed to fetch Cinemeta videos for IMDB ${imdbId}:`, error.message || error || 'Unknown error');
          return null;
        })
      : Promise.resolve(null);

    const seasonsString = Utils.genSeasonsString(seasons);
    const seasonPromise = Promise.all(
      seasonsString.map(el => moviedb.tvInfo({ id: tmdbId, language, append_to_response: el }, config))
    );

    const [imdbMeta, seasonResponses] = await Promise.all([cinemetaPromise, seasonPromise]);

    let cinemetaVideos = imdbMeta?.videos || [];
    if (cinemetaVideos && cinemetaVideos.length > 0) {
      logger.debug(`[ID Builder] Fetched ${cinemetaVideos.length} Cinemeta videos for IMDB ${imdbId}`);
    }
    
    // Extract and combine all season data into an array
    const seasonDetails = [];
    seasonResponses.forEach(response => {
      Object.entries(response)
        .filter(([key]) => key.startsWith('season/'))
        .forEach(([key, seasonData]) => {
          seasonDetails.push(seasonData);
        });
    });
    loadedSeasonDetails = seasonDetails;
    const isAnimeContent = isAnimeFunc(seriesData, seriesData.genres) || kitsuId || malId;
    logger.debug(`[TmdbSeriesMeta] isAnimeContent: ${isAnimeContent}`);
    
    const validImdbSeasons = new Set();
    const validTmdbSeasonNumbers = new Set();
    if (cinemetaVideos && cinemetaVideos.length > 0) {
      const episodesBySeason = cinemetaVideos.reduce((acc, ep) => {
        if (ep.season > 0) { // Ignore season 0 specials
          if (!acc[ep.season]) acc[ep.season] = [];
          acc[ep.season].push(ep);
        }
        return acc;
      }, {});

      for (const seasonNum in episodesBySeason) {
        const hasReleasedEpisode = episodesBySeason[seasonNum].some(ep => ep.released || ep.firstAired);
        if (hasReleasedEpisode) {
          validImdbSeasons.add(parseInt(seasonNum, 10));
        }
      }
    }
    for (const season of tmdbSeasons) {
      if (season.season_number > 0 && season.air_date) {
        validTmdbSeasonNumbers.add(season.season_number);
      }
    }
    const imdbSeasons = Array.from(validImdbSeasons);
    const validTmdbSeasons = tmdbSeasons.filter(season => validTmdbSeasonNumbers.has(season.season_number));
    const tmdbSeasonsMissingFromImdb = Array.from(validTmdbSeasonNumbers).filter(num => !validImdbSeasons.has(num));

    logger.debug(`[TMDB] Filtered IMDB seasons to valid ones: ${imdbSeasons.length}`);
    // get season posters
    const tmdbSeasonNames = validTmdbSeasons.map(season => {
      // For anime, include series name for better specificity
      const seasonPattern = /^season\s+\d+$/i;
      const seasonName = season?.name || `Season ${season?.season_number}`;
      if (validTmdbSeasons.length === 1) {
        return seriesData.name;
      }
      else {
        if (seasonPattern.test(seasonName)) {
          // Generic season name like "Season 1", add series name
          return `${seriesData.name} ${seasonName}`;
        } else {
          // Season name already has more specific info, use as is
          return seasonName;
        }
      }
    });
    let resolvedImdbResults = [];
    let allTmdbSeasonsMapToSameImdb = false;
    
    if (tmdbSeasonsMissingFromImdb.length > 0) {
      // Only do name-to-imdb lookup for seasons IMDB has no episodes for
      const imdbResults = tmdbSeasonNames.map(name => new Promise((resolve, reject) => {
        nameToImdb({ name: name, type: 'series' }, (err, result) => {
          if (err) {
            logger.warn(`[TMDB] Failed to get IMDB ID for season name "${name}": ${err?.message || err}`);
            resolve(null);
          } else {
            logger.debug(`[TMDB] IMDB ID for season name "${name}":`, result);
            resolve(result);
          }
        });
      }));
      
      resolvedImdbResults = await Promise.all(imdbResults);
      const firstResolvedImdbId = resolvedImdbResults[0];
      allTmdbSeasonsMapToSameImdb = !!firstResolvedImdbId && resolvedImdbResults.every(id => id && id === firstResolvedImdbId);
    }
    logger.debug(`[TMDB] TMDB seasons: ${validTmdbSeasons.length}, IMDB seasons: ${imdbSeasons.length}, missing from IMDB: ${tmdbSeasonsMissingFromImdb.join(',') || 'none'}`);
    
    // Only fetch IMDB videos if we have resolved IMDB results
    const imdbVideos = resolvedImdbResults.length > 0 
      ? await Promise.all(resolvedImdbResults.map(imdbId => idMapper.getCinemetaVideosForImdbSeries(imdbId)))
      : [];
    const nowMs = Date.now();
    const imdbEpisodeMap = imdbId && cinemetaVideos.length > 0 && idProvider !== 'kitsu' && idProvider !== 'mal'
      ? buildImdbEpisodeIdMap(
          imdbId,
          seasonDetails.flatMap(season => season.episodes || []),
          cinemetaVideos,
          ep => ep.season_number,
          ep => ep.episode_number
        )
      : new Map();
    const videosPromises = seasonDetails.flatMap(season => 
      (season.episodes || []).map(async ep => {
        let episodeId = null; 
        if(ep.season_number === 0) {
          episodeId = `${imdbId || `tmdb:${tmdbId}`}:0:${ep.episode_number}`;
        } else {
          if (idProvider === 'kitsu' && kitsuId) {
            // Use season-specific Kitsu ID if available
            const seasonalKitsuId = seasonToKitsuIdMap.get(ep.season_number);
            if (seasonalKitsuId) {
              // Check if episode-level mapping is needed (like Dan Da Dan scenario)
              const franchiseInfo = await idMapper.getFranchiseInfoFromTmdbId(tmdbId);
              if (franchiseInfo && franchiseInfo.needsEpisodeMapping) {
                // Use episode-level mapping for this specific episode
                  const episodeMapping = await idMapper.resolveKitsuIdForEpisodeByTmdb(tmdbId, ep.season_number, ep.episode_number, ep.air_date);
                if (episodeMapping) {
                  episodeId = `kitsu:${episodeMapping.kitsuId}:${episodeMapping.episodeNumber}`;
                  logger.debug(`[ID Builder] Episode-level mapping: TMDB S${ep.season_number}E${ep.episode_number} → Kitsu ID ${episodeMapping.kitsuId} E${episodeMapping.episodeNumber}`);
                } else {
                  // Fallback to season-level mapping
                  episodeId = `kitsu:${seasonalKitsuId}:${ep.episode_number}`;
                }
              } else {
                // Use regular season-level mapping
                episodeId = `kitsu:${seasonalKitsuId}:${ep.episode_number}`;
              }
            }
          } 
          else if (idProvider === 'mal' && malId) {
            const seasonalKitsuId = seasonToKitsuIdMap.get(ep.season_number);
            const seasonalMalId = idMapper.getMappingByKitsuId(seasonalKitsuId)?.mal_id;
            if (seasonalMalId) {
              episodeId = `mal:${seasonalMalId}:${ep.episode_number}`;
            }
          }
          else {
            // Use episode-level IMDB mapping with air dates
              if (imdbId && cinemetaVideos.length > 0) {
                const mappedEpisodeId = imdbEpisodeMap.get(`${ep.season_number}:${ep.episode_number}`);
                if (mappedEpisodeId) {
                  episodeId = mappedEpisodeId;
                } else if (validImdbSeasons.has(ep.season_number)) {
                  episodeId = `${imdbId}:${ep.season_number}:${ep.episode_number}`;
                } else {
                  if (allTmdbSeasonsMapToSameImdb) {
                    logger.debug(`[ID Builder] All TMDB seasons map to the same IMDB ID`);
                    // Case 1: All TMDB seasons map to the same IMDB ID
                    const commonImdbId = resolvedImdbResults[0];
                    if (commonImdbId) {
                      // Find which TMDB season this episode belongs to
                      const tmdbSeason = validTmdbSeasons.find(s => s.season_number === ep.season_number);
                      const tmdbSeasonName = tmdbSeason ? tmdbSeason.name : `Season ${ep.season_number}`;
                      
                      const imdbEpisodeId = await idMapper.getImdbEpisodeIdFromTmdbEpisodeWhenAllSeasonsMapToSameImdb(
                        tmdbId,
                        ep.season_number,
                        ep.episode_number,
                        ep.air_date,
                        commonImdbId,
                        cinemetaVideos,
                        tmdbSeasonName,
                        season.episodes?.length || 0
                      );
                      
                      if (imdbEpisodeId) {
                        episodeId = imdbEpisodeId;
                      } else {
                        // Fallback to TMDB ID
                        episodeId = `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`;
                      }
                      } else {
                            // Fallback to TMDB ID
                        episodeId = `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`;
                      }
                  }
                  else {
                    logger.debug(`[ID Builder] Different TMDB seasons map to different IMDB IDs`);
                    // Case 2: Different TMDB seasons map to different IMDB IDs
                    // Find the IMDB ID for this specific TMDB season
                    if(isAnimeContent) {
                      const tmdbSeason = validTmdbSeasons.find(s => s.season_number === ep.season_number);
                      const tmdbSeasonIndex = validTmdbSeasons.indexOf(tmdbSeason);
                      const seasonImdbId = resolvedImdbResults[tmdbSeasonIndex];
                      
                      if (seasonImdbId && imdbVideos[tmdbSeasonIndex]) {
                        // Use the specific IMDB videos for this season
                        const seasonImdbVideos = imdbVideos[tmdbSeasonIndex];
                        
                        // Try to find the episode in the specific IMDB series
                        const imdbEpisodeId = idMapper.getImdbEpisodeIdFromTmdbEpisode(
                          tmdbId,
                          ep.season_number,
                          ep.episode_number,
                          ep.air_date,
                          seasonImdbVideos,
                          seasonImdbId
                        );
                        
                        if (imdbEpisodeId) {
                          episodeId = imdbEpisodeId;
                        } else {
                          // Fallback to the specific IMDB ID
                          episodeId = `${seasonImdbId}:${ep.season_number}:${ep.episode_number}`;
                        }
                      } else {
                        episodeId = `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`;
                      }
                    } else {
                      // Non-anime content - use TMDB ID as fallback
                      episodeId = `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`;
                    }
                  }
                }
            }
          }
        }
        
        if (!episodeId) {
          episodeId = `tmdb:${tmdbId}:${ep.season_number}:${ep.episode_number}`;
        }

        const releasedAt = ep.air_date
          ? resolveReleaseTimestamp(ep.air_date, { originCountry: seriesData.origin_country?.[0] })
          : null;
        let thumbnailUrl;
        {
          const isUnaired = !releasedAt || releasedAt.getTime() > nowMs;
          if (ep.still_path) {
            thumbnailUrl = `https://image.tmdb.org/t/p/w500${ep.still_path}`;
          } else if (isUnaired) {
            const season = seasonDetails.find(s => s.season_number === ep.season_number) || seasons?.find(s => s.season_number === ep.season_number);
            if (background) {
              thumbnailUrl = background;
            } else if (season?.poster_path) {
              thumbnailUrl = `https://image.tmdb.org/t/p/w500${season.poster_path}`;
            } else {
              thumbnailUrl = null;
            }
          } else {
            thumbnailUrl = background || `${host}/missing_thumbnail.png`;
          }
        }

        const finalThumbnail = thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
          ? `${host}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
          : thumbnailUrl;
        
        return {
          id: episodeId,
          title: ep.name || `Episode ${ep.episode_number}`,
          season: ep.season_number,
          episode: ep.episode_number,
          released: releasedAt ? releasedAt.toISOString() : null,
          available: isReleasedBy(releasedAt, nowMs),
          overview: ep.overview,
          thumbnail: finalThumbnail,
          runtime: Utils.parseRunTime(ep.runtime),
        };
      })
    );

    
    videos = (await Promise.all(videosPromises)).filter(Boolean);
  }
  const runtime = await resolveSeriesRuntime(seriesData, loadedSeasonDetails);
  let overview = seriesData.overview;
  overview = Utils.processOverviewTranslations(seriesData.translations, language, overview);
  let finalName = seriesData.name;
  finalName = Utils.processTitleTranslations(
    seriesData.translations,
    language,
    finalName,
    'series',
    seriesData.original_language,
    seriesData.original_name
  );

  const releaseInfo = Utils.buildReleaseInfo(
    seriesData.first_air_date,
    seriesData.last_air_date,
    Utils.isTmdbSeriesOngoing(seriesData.status)
  );

  const certifications = buildCertificationMap({ tmdbTv: seriesData.content_ratings });
  const certification = certifications?.US ?? null;
  let links = [ ...Utils.buildLinks(imdbRating, imdbId, name, 'series', seriesData.genres, credits, language, castCount, userUUID)];

  // Priority: User's language -> English (most common) -> All trailers
  const allTrailers = Utils.parseTrailers(trailers);
  const userLangTrailers = allTrailers.filter(trailer => trailer.lang === langCode);
  const englishTrailers = allTrailers.filter(trailer => trailer.lang === 'en');

  // Prefer user's language, fallback to English, then all available
  const finalTrailers = userLangTrailers.length > 0 ? userLangTrailers : (englishTrailers.length > 0 ? englishTrailers : allTrailers);

  logger.debug(`[TmdbSeriesMeta] imdbId: ${imdbId}, stremioId: ${stremioId}`);
  const meta = {
    id: imdbId || stremioId,
    type: 'series',
    _metaProvider: 'tmdb',
    keywords: moviedb.keywordNamesOf(seriesData),
    name: finalName,
    imdb_id: imdbId,
    slug: Utils.parseSlug('series', finalName, null, stremioId),
    genres: Utils.parseGenres(seriesData.genres),
    description: Utils.addMetaProviderAttribution(overview, 'TMDB', config),
    year: seriesData.first_air_date ? seriesData.first_air_date.substring(0, 4) : "",
    releaseInfo: releaseInfo,
    released: seriesData.first_air_date ? resolveReleaseTimestamp(seriesData.first_air_date, { originCountry: seriesData.origin_country?.[0] }).toISOString() : null,
    status: seriesData.status,
    _stability: deriveStabilityStamp('tmdb', seriesData, 'series'),
    _completeness: Utils.classifyTmdbLocalization(seriesData, language, 'series'),
    imdbRating,
    poster: Utils.isPosterRatingEnabled(config) ? posterProxyUrl : poster,
    _rawPosterUrl: _rawPosterUrl,
    _providerArt: { poster: tmdbPosterUrl, background: tmdbBackgroundUrl, logo: tmdbLogoUrl, landscape: tmdbLandscapePosterUrl, originalLanguage, originCountries, anime: isAnime, policy: artPolicyOf(config) },
    background: background,
    landscapePoster: landscapePosterUrl,
    logo: logoUrl,
    trailers: finalTrailers,
    links: links,
    videos: videos,
    behaviorHints: {
      defaultVideoId: null,
      hasScheduledVideos: true,
    },
    app_extras: { cast: Utils.parseCast(credits), directors: directorDetails, writers: writerDetails, seasonPosters: tmdbSeasonPosters, certifications, certification },
    ...tmdbDetails(seriesData),
    ...stampIds(allIds),
  };
  if (runtime) {
    meta.runtime = Utils.parseRunTime(runtime);
  }
  return meta;
}

async function buildTvdbMovieResponse(stremioId, movieData, language, config, userUUID, enrichmentData = {}, isAnime = false) {
  const tvdbId = movieData.id;
  const { allIds } = enrichmentData;
  let kitsuId = allIds?.kitsuId;
  let imdbId = allIds?.imdbId;
  let tmdbId = allIds?.tmdbId;
  const prefersImdb = isAnime && !!config.mal?.useImdbIdForCatalogAndSearch;
  kitsuId = kitsuId || idMapper.getMappingByTmdbId(tmdbId, 'movie')?.kitsu_id;

  const { year, image: tvdbPosterPath, remoteIds, characters } = movieData;
  const { code3: langCode3, resolved: langResolved } = await to3LetterCodeResolved(language, config);
  const langChain = tvdbLanguageChain(langCode3);
  const nameTranslations = movieData.translations?.nameTranslations || [];
  const overviewTranslations = movieData.translations?.overviewTranslations || [];
  const translatedName = pickTranslation(nameTranslations, langChain, 'name')
             || movieData.name;
  const overview = pickTranslation(overviewTranslations, langChain, 'overview')
    || movieData.overview;
  
  let idProvider = config.providers?.anime_id_provider || 'kitsu';
  if (idProvider === 'retain') {
    if (stremioId.startsWith('mal:')) idProvider = 'mal';
    else if (stremioId.startsWith('kitsu:')) idProvider = 'kitsu';
    else if (stremioId.startsWith('tt')) idProvider = 'imdb';
    else idProvider = 'kitsu';
  }

  const castCount = config.castCount;

  // Get artwork based on art provider preference
  const tvdbPosterUrl = findArtwork(movieData.artworks, 14, langCode3, config) || `${host}/missing_poster.png`;
  const tvdbBackgroundUrl = findArtwork(movieData.artworks, 15, null, config);
  const tvdbLogoUrl = findArtwork(movieData.artworks, 25, langCode3, config);
  const tvdbLandscapePosterUrl = findArtwork(movieData.artworks, 15, langCode3, config);
  let poster, background, logoUrl, imdbRatingValue, landscapePosterUrl;
  
  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  // check if stremioId starts with one of the animeIdProviders
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const artwork = await getAnimeArtwork(allIds, config, tvdbPosterUrl, tvdbBackgroundUrl, 'movie');
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    imdbRatingValue = artwork.imdbRatingValue;
    landscapePosterUrl = artwork.landscapePosterUrl;
  } else {
    [poster, background, logoUrl, imdbRatingValue, landscapePosterUrl] = await Promise.all([
      Utils.getMoviePoster({ tmdbId: tmdbId?.toString(), tvdbId: tvdbId?.toString(), imdbId: imdbId, metaProvider: 'tvdb', fallbackPosterUrl: tvdbPosterUrl }, config),
      Utils.getMovieBackground({ tmdbId: tmdbId?.toString(), tvdbId: tvdbId?.toString(), imdbId: imdbId, metaProvider: 'tvdb', fallbackBackgroundUrl: tvdbBackgroundUrl }, config),
      Utils.getMovieLogo({ tmdbId: tmdbId?.toString(), tvdbId: tvdbId?.toString(), imdbId: imdbId, metaProvider: 'tvdb', fallbackLogoUrl: tvdbLogoUrl }, config),
      getImdbRating(imdbId, 'movie'),
      Utils.getMovieBackground({ tmdbId: tmdbId?.toString(), tvdbId: tvdbId?.toString(), imdbId: imdbId, metaProvider: 'tvdb', fallbackBackgroundUrl: tvdbLandscapePosterUrl }, config, true)
    ]);
  }
  const imdbRating = imdbRatingValue || "N/A";
  
  const fallbackPosterUrl = poster || tvdbPosterUrl || `${host}/missing_poster.png`;
  const _rawPosterUrl = fallbackPosterUrl;
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'movie', imdbId, fallbackPosterUrl, language, config);
  const movieCredits = {
    cast: (characters || [])
      .filter(c => c.peopleType === 'Actor')
      .map(c => ({
        name: c.personName,
        character: c.name,
        photo: c.image || c.personImgURL,
        peopleId: c.peopleId
      }))
      .filter(c => c.name),
    crew: []
  };
  
  const directors = (characters || []).filter(c => c.peopleType === 'Director').map(c => c.personName).filter(Boolean);
  const writers = (characters || []).filter(c => c.peopleType === 'Writer').map(c => c.personName).filter(Boolean);


  const directorLinks = directors.map(d => ({
    name: d,
    category: 'Directors',
    url: `stremio:///search?search=${d}`
  }));

  const directorDetails = (characters || []).filter(c => c.peopleType === 'Director').map(d => ({
    name: d.personName,
    character: d.name,
    photo: d.image || d.personImgURL,
    tvdbId: d.peopleId
  })).filter(d => d.name);

  const writerDetails = (characters || []).filter(c => c.peopleType === 'Writer').map(w => ({
    name: w.personName,
    character: w.name,
    photo: w.image || w.personImgURL,
    tvdbId: w.peopleId
  })).filter(w => w.name);

  const writerLinks = writers.map(w => ({
    name: w,
    category: 'Writers',
    url: `stremio:///search?search=${w}`
  }));
  
  const { trailers: allTrailers } = Utils.parseTvdbTrailers(movieData.trailers, translatedName);
  const trailers = Utils.selectTvdbTrailersByLanguage(allTrailers, langCode3, language);

  if(!logoUrl && imdbId && await imdb.metahubImageExists(imdbId, 'logo')){
    logoUrl =  imdb.getLogoFromImdb(imdbId);
  }


  let release_dates = null;
  let tmdbKeywords;
  if (tmdbId) {
    try {
      const tmdbMovie = await moviedb.movieInfo({ id: String(tmdbId), append_to_response: 'release_dates,keywords' }, config);
      tmdbKeywords = moviedb.keywordNamesOf(tmdbMovie);
      if (tmdbMovie?.release_dates) release_dates = tmdbMovie.release_dates;
    } catch (e) {}
  }
  const certifications = buildCertificationMap({ tmdbMovie: release_dates, tvdbRatings: movieData.contentRatings, tvdbContentType: 'movie' });
  const certification = certifications?.US ?? null;
  let links = Utils.buildLinks(imdbRating, imdbId, translatedName, 'movie', movieData.genres, movieCredits, language, castCount, userUUID, true, 'tvdb');
  if (!Array.isArray(links)) links = [];
  else links = [...links];
  links.push(...directorLinks, ...writerLinks);
 
  //console.log(tvdbShow.artworks?.find(a => a.type === 2)?.image);
  return {
    id: isAnime && !(prefersImdb && imdbId) ? stremioId : imdbId || stremioId,
    ...(prefersImdb && !imdbId ? { _awaitingImdb: true } : {}),
    type: 'movie',
    _metaProvider: 'tvdb',
    keywords: tmdbKeywords,
    name: translatedName,
    imdb_id: imdbId,
    slug: Utils.parseSlug('movie', translatedName, null, stremioId),
    genres: movieData.genres?.map(g => g.name) || [],
    description: Utils.addMetaProviderAttribution(overview, 'TVDB', config),
    director: directors,
    writer: writers,
    year: year,
    releaseInfo: year,
    released: movieData.first_release.date ? resolveReleaseTimestamp(movieData.first_release.date, { originCountry: movieData.originalCountry }).toISOString() : null,
    _stability: deriveStabilityStamp('tvdb', movieData, 'movie'),
    _completeness: { ...classifyTvdbLocalization(movieData, langChain), langResolved },
    runtime: Utils.parseRunTime(movieData.runtime),
    country: movieData.originalCountry,
    _originalLanguage: movieData.originalLanguage || null,
    imdbRating,
    poster: Utils.isPosterRatingEnabled(config) ? posterProxyUrl : poster,
    _rawPosterUrl: _rawPosterUrl,
    _providerArt: { poster: tvdbPosterUrl, background: tvdbBackgroundUrl, logo: tvdbLogoUrl, landscape: tvdbLandscapePosterUrl, anime: isAnime, policy: artPolicyOf(config) },
    background: background,
    landscapePoster: landscapePosterUrl,
    logo: processLogo(logoUrl),
    trailers: trailers,
    behaviorHints: {
      defaultVideoId: kitsuId && idProvider === 'kitsu' ? `kitsu:${kitsuId}` : imdbId ? imdbId : stremioId,
      hasScheduledVideos: false
    },
    links: links,
    app_extras: { cast: Utils.parseCast(movieCredits, undefined, 'tvdb'), directors: directorDetails, writers: writerDetails, releaseDates: release_dates, certifications, certification },
    ...tvdbMovieDetails(movieData),
    ...stampIds(allIds),
  };
}

async function tvdbAbsoluteToImdbHelper(tvdbShow, config){
  const seasonLayoutMap = new Map(); 
      
  if (config.tvdbSeasonType === 'absolute') {
    const officialSeasons = (tvdbShow.seasons || [])
      .filter(s => s.type?.type === 'official' && s.number > 0)
      .sort((a, b) => a.number - b.number);

    const seasonDetailPromises = officialSeasons.map(s => tvdb.getSeasonExtended(s.id, config));
    const detailedSeasons = (await Promise.all(seasonDetailPromises)).filter(Boolean);

    let cumulativeEpisodes = 0;
    for (const season of detailedSeasons) {
      const episodeCount = season.episodes?.length || 0;
      const start = cumulativeEpisodes + 1;
      const end = cumulativeEpisodes + episodeCount;
      for (let i = start; i <= end; i++) {
        seasonLayoutMap.set(i, {
          seasonNumber: season.number,
          episodeNumber: i - start + 1
        });
      }
      cumulativeEpisodes = end;
    }
    logger.debug(`[ID Builder] Built absolute-to-seasonal map for tvdb:${tvdbShow.id}`);
  }
  return seasonLayoutMap;
}

function normalizeTvdbSeasons(seasons, episodes) {
  const hasYearSeasons = seasons.some(s => s.number > 1900);
  
  if (!hasYearSeasons) {
    return { seasons, episodes };
  }

  const sortedSeasons = [...seasons].sort((a, b) => a.number - b.number);
  
  const seasonMap = new Map();
  const normalizedSeasons = [];
  
  const specials = sortedSeasons.find(s => s.number === 0);
  if (specials) {
    normalizedSeasons.push(specials);
  }

  let seasonCounter = 1;
  sortedSeasons.forEach(season => {
    if (season.number === 0) return;
    
    seasonMap.set(season.number, seasonCounter);
    
    normalizedSeasons.push({
      ...season,
      number: seasonCounter,
      name: season.name || `Season ${seasonCounter} (${season.number})`
    });
    
    seasonCounter++;
  });

  const normalizedEpisodes = episodes.map(ep => {
    if (ep.seasonNumber === 0) return ep;
    
    const newSeasonNumber = seasonMap.get(ep.seasonNumber);
    if (newSeasonNumber) {
      return {
        ...ep,
        seasonNumber: newSeasonNumber,
        originalSeasonNumber: ep.seasonNumber
      };
    }
    return ep;
  });

  return { seasons: normalizedSeasons, episodes: normalizedEpisodes };
}



/**
 * Map provider episodes (TVDB or TMDB) to IMDb episode IDs by chronological
 * position when both sources list the same total number of non-special
 * episodes but group them into different per-season counts (e.g. Lupin).
 */
function buildImdbEpisodeIdMap(imdbId, providerEpisodes, imdbVideos, getSeason, getEpisode) {
  const map = new Map();
  if (!imdbId || !Array.isArray(providerEpisodes) || !Array.isArray(imdbVideos)) {
    return map;
  }

  const providerEps = providerEpisodes
    .filter(ep => getSeason(ep) > 0 && getEpisode(ep) > 0)
    .sort((a, b) => getSeason(a) - getSeason(b) || getEpisode(a) - getEpisode(b));
  const imdbEps = imdbVideos
    .filter(v => v.season > 0 && v.episode > 0)
    .sort((a, b) => a.season - b.season || a.episode - b.episode);

  if (providerEps.length === 0 || providerEps.length !== imdbEps.length) {
    return map;
  }

  const countBySeason = (items, seasonFn) => {
    const counts = {};
    for (const item of items) {
      const season = seasonFn(item);
      counts[season] = (counts[season] || 0) + 1;
    }
    return counts;
  };

  const providerCounts = countBySeason(providerEps, getSeason);
  const imdbCounts = countBySeason(imdbEps, v => v.season);
  const providerKeys = Object.keys(providerCounts).sort((a, b) => Number(a) - Number(b));
  const imdbKeys = Object.keys(imdbCounts).sort((a, b) => Number(a) - Number(b));
  const sameSplit =
    providerKeys.length === imdbKeys.length &&
    providerKeys.every((key, i) => key === imdbKeys[i] && providerCounts[key] === imdbCounts[key]);

  if (sameSplit) {
    return map;
  }

  providerEps.forEach((ep, i) => {
    map.set(`${getSeason(ep)}:${getEpisode(ep)}`, `${imdbId}:${imdbEps[i].season}:${imdbEps[i].episode}`);
  });
  return map;
}

async function buildTvdbSeriesResponse(stremioId, tvdbShow, tvdbEpisodes, language, config, userUUID, enrichmentData = {}, isAnime = false, includeVideos = true) {
  const { year, image: tvdbPosterPath, remoteIds, characters, episodes } = tvdbShow;
  const { allIds } = enrichmentData;
  const kitsuId = allIds?.kitsuId;
  
  // Resolve 'retain' to actual provider based on stremioId
  let idProvider = config.providers?.anime_id_provider;
  if (idProvider === 'retain' && isAnime) {
    if (stremioId.startsWith('mal:')) idProvider = 'mal';
    else if (stremioId.startsWith('kitsu:')) idProvider = 'kitsu';
    else if (stremioId.startsWith('tt')) idProvider = 'imdb';
    else idProvider = 'imdb';
  }
  
  const { code3: langCode3, resolved: langResolved } = await to3LetterCodeResolved(language, config);
  const nameTranslations = tvdbShow.translations?.nameTranslations || [];
  const overviewTranslations = tvdbShow.translations?.overviewTranslations || [];
  const langChain = tvdbLanguageChain(langCode3);
  const translatedName = pickTranslation(nameTranslations, langChain, 'name') || tvdbShow.name;
  const overview = pickTranslation(overviewTranslations, langChain, 'overview') || tvdbShow.overview;
  let imdbId = allIds?.imdbId;
  const tmdbId = allIds?.tmdbId;
  const tvdbId = tvdbShow.id;
  const malId = allIds?.malId;
  const castCount = config.castCount;
  imdbId = imdbId || tvdbShow.remoteIds?.find(id => id.sourceName === 'IMDB')?.id
  const prefersImdb = isAnime && !!config.mal?.useImdbIdForCatalogAndSearch;

  // Get artwork based on art provider preference
  const tvdbPosterUrl = findArtwork(tvdbShow.artworks, 2, langCode3, config) || `${host}/missing_poster.png`;
  const tvdbBackgroundUrl = findArtwork(tvdbShow.artworks, 3, null, config);
  const tvdbLogoUrl = findArtwork(tvdbShow.artworks, 23, langCode3, config);
  const tvdbLandscapePosterUrl = findArtwork(tvdbShow.artworks, 3, langCode3, config);
  let poster, background, logoUrl, imdbRatingValue, landscapePosterUrl;
  // console log art provider preference
  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  // check if stremioId starts with one of the animeIdProviders
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const artwork = await getAnimeArtwork(allIds, config, tvdbPosterUrl, tvdbBackgroundUrl, 'series');
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    imdbRatingValue = artwork.imdbRatingValue;
    landscapePosterUrl = artwork.landscapePosterUrl;
  } else {
    [poster, background, logoUrl, imdbRatingValue, landscapePosterUrl] = await Promise.all([
      Utils.getSeriesPoster({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvdb', fallbackPosterUrl: tvdbPosterUrl }, config),
      Utils.getSeriesBackground({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvdb', fallbackBackgroundUrl: tvdbBackgroundUrl }, config),
      Utils.getSeriesLogo({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvdb', fallbackLogoUrl: tvdbLogoUrl }, config),
      getImdbRating(imdbId, 'series'),
      Utils.getSeriesBackground({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvdb', fallbackBackgroundUrl: tvdbLandscapePosterUrl }, config, true)
  ]);
  }
  const imdbRating = imdbRatingValue || "N/A";
  const fallbackPosterUrl = poster || tvdbPosterUrl || `${host}/missing_poster.png`;
  const _rawPosterUrl = fallbackPosterUrl;
  // Top Poster API only supports IMDb and TMDB IDs, not TVDB
  // Use IMDb or TMDB ID if available when Top Poster API is selected
  let posterProxyId = `tvdb:${tvdbShow.id}`;
  if (config.posterRatingProvider === 'top' && (imdbId || tmdbId)) {
    posterProxyId = imdbId || `tmdb:${tmdbId}`;
  }
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'series', posterProxyId, fallbackPosterUrl, language, config);
  const tvdbCredits = {
    cast: [...(characters || [])]
      .filter(c => c.peopleType === 'Actor')
      .sort((a, b) => {
        if (a.isFeatured !== b.isFeatured) {
          return a.isFeatured ? -1 : 1;
        }
        const sortA = (a.sort === null || a.sort === undefined) ? 999 : Number(a.sort);
        const sortB = (b.sort === null || b.sort === undefined) ? 999 : Number(b.sort);
        
        return sortA - sortB;
      })
      .map(c => ({
        name: c.personName,
        character: c.name,
        photo: c.image || c.personImgURL,
        peopleId: c.peopleId
      }))
      .filter(c => c.name),
    crew: []
  };

  const directors = (characters || []).filter(c => c.peopleType === 'Director').map(c => c.personName).filter(Boolean);
  const writers = (characters || []).filter(c => c.peopleType === 'Writer').map(c => c.personName).filter(Boolean);

  
  const directorDetails = (characters || []).filter(c => c.peopleType === 'Director').map(d => ({
    name: d.personName,
    character: d.name,
    photo: d.image || d.personImgURL,
    tvdbId: d.peopleId
  })).filter(d => d.name);

  const writerDetails = (characters || []).filter(c => c.peopleType === 'Writer').map(w => ({
    name: w.personName,
    character: w.name,
    photo: w.image || w.personImgURL,
    tvdbId: w.peopleId
  })).filter(w => w.name);

  const directorLinks = directors.map(d => ({
    name: d,
    category: 'Directors',
    url: `stremio:///search?search=${d}`
  }));

  const writerLinks = writers.map(w => ({
    name: w,
    category: 'Writers',
    url: `stremio:///search?search=${w}`
  }));

  const { trailers: allTrailers } = Utils.parseTvdbTrailers(tvdbShow.trailers, translatedName);
  const trailers = Utils.selectTvdbTrailersByLanguage(allTrailers, langCode3, language);





  let videos = [];
  let officialSeasons = (tvdbShow.seasons || [])
    .filter(s => s.type?.type === 'official')
    .sort((a, b) => a.number - b.number);
    
  let episodeList = tvdbEpisodes?.episodes || [];

  const normalizedData = normalizeTvdbSeasons(officialSeasons, episodeList);
  officialSeasons = normalizedData.seasons;
  episodeList = normalizedData.episodes;

  const seasonPosters = {};
  officialSeasons.forEach(season => {
    const poster = pickSeasonPoster(season, langCode3, config);
    if (poster) seasonPosters[season.number] = poster;
  });

  if(includeVideos) {
    const seasonToKitsuIdMap = new Map();
    const absoluteToSeasonalMap = new Map();

    

    if (isAnime) {

      const seasonDetailPromises = officialSeasons.filter(s => s.number > 0).map(s => tvdb.getSeasonExtended(s.id, config));
      const detailedSeasons = (await Promise.all(seasonDetailPromises)).filter(Boolean);

      /*const kitsuMapPromises = detailedSeasons.map(async (season) => {
          const seasonalKitsuId = await idMapper.resolveKitsuIdFromTvdbSeason(tvdbId, season.number);
          if (seasonalKitsuId) {
              seasonToKitsuIdMap.set(season.number, seasonalKitsuId);
          }
      });
      await Promise.all(kitsuMapPromises);
      console.log(`[ID Builder] Built Season-to-Kitsu map for tvdb:${tvdbId}:`, seasonToKitsuIdMap);*/

      if (config.tvdbSeasonType === 'absolute') {
        let cumulativeEpisodes = 0;
        for (const season of detailedSeasons) {
          const episodeCount = season.episodes?.length || 0;
          const start = cumulativeEpisodes + 1;
          const end = cumulativeEpisodes + episodeCount;
          for (let i = start; i <= end; i++) {
            absoluteToSeasonalMap.set(i, {
              seasonNumber: season.number,
              episodeNumber: i - start + 1
            });
          }
          cumulativeEpisodes = end;
        }
      }
    }
    let imdbSeasonLayoutMap = new Map(); 
    if(config.tvdbSeasonType === 'absolute'){
      imdbSeasonLayoutMap = await tvdbAbsoluteToImdbHelper(tvdbShow, config);
    }
    
    
    // Without an IMDb id, an anime under the IMDb provider numbers its episodes by the id it was asked by, as its meta id does.
    const askedEpisodeIds = isAnime && !imdbId && idProvider !== 'kitsu' && idProvider !== 'mal'
      ? (stremioId.startsWith('mal:') ? 'mal' : stremioId.startsWith('kitsu:') ? 'kitsu' : null)
      : null;
    const usesImdbEpisodeIds =
      Boolean(imdbId) &&
      config.tvdbSeasonType !== 'absolute' &&
      !askedEpisodeIds &&
      !(idProvider === 'kitsu' && isAnime) &&
      !(idProvider === 'mal' && (!config.mal?.useImdbIdForCatalogAndSearch || (prefersImdb && !imdbId)));
    let imdbEpisodeMap = new Map();
    if (usesImdbEpisodeIds) {
      const imdbMeta = await imdb.getMetaFromImdb(imdbId, 'series', stremioId).catch(error => {
        logger.warn(`[TVDB] Failed to fetch Cinemeta videos for IMDB ${imdbId}: ${error?.message || error}`);
        return null;
      });
      imdbEpisodeMap = buildImdbEpisodeIdMap(
        imdbId,
        episodeList,
        imdbMeta?.videos,
        ep => ep.seasonNumber,
        ep => ep.number
      );
    }
    const nowMs = Date.now();
    videos = await Promise.all(
      episodeList.map(async (episode) => {
          const releasedAt = episode.aired
            ? resolveReleaseTimestamp(episode.aired, { originCountry: tvdbShow.originalCountry, airsTime: tvdbShow.airsTime })
            : null;
          let thumbnailUrl;
          {
            const isUnaired = !releasedAt || releasedAt.getTime() > nowMs;
            if (episode.image) {
              thumbnailUrl = episode.image.startsWith('http') ? episode.image : `${TVDB_IMAGE_BASE}${episode.image}`;
            } else if (isUnaired) {
              const season = officialSeasons.find(s => s.number === episode.seasonNumber);
              if (background) {
                thumbnailUrl = background;
              } else if (seasonPosters[season?.number]) {
                const seasonPoster = seasonPosters[season.number];
                thumbnailUrl = seasonPoster.startsWith('http') ? seasonPoster : `${TVDB_IMAGE_BASE}${seasonPoster}`;
              } else {
                thumbnailUrl = null;
              }
            } else {
              thumbnailUrl = background || `${host}/missing_thumbnail.png`;
            }
          }

          const finalThumbnail = thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
              ? `${host}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
              : thumbnailUrl;
          let episodeId;
          if (episode.seasonNumber === 0) {
            episodeId = `${imdbId || `tvdb:${tvdbId}`}:0:${episode.number}`;
          } 
          else if ((idProvider === 'kitsu' && isAnime) || askedEpisodeIds === 'kitsu') {
            if ((config.tvdbSeasonType === 'default' || config.tvdbSeasonType === 'official')){
              const anidbEpisodeInfo = await resolveAnidbEpisodeFromTvdbEpisode(tvdbId, episode.seasonNumber, episode.number);
              if (anidbEpisodeInfo) {
                // Get Kitsu ID from AniDB ID using the existing idMapper
                const kitsuMapping = await idMapper.getMappingByAnidbId(anidbEpisodeInfo.anidbId);
                if (kitsuMapping?.kitsu_id) {
                  episodeId = `kitsu:${kitsuMapping.kitsu_id}:${anidbEpisodeInfo.anidbEpisode}`;
                }
              }
              if (!episodeId) {
                const listed = idMapper.resolveKitsuEpisodeFromTvdbMapping(tvdbId, episode.seasonNumber, episode.number);
                const listedAnidb = listed ? idMapper.getMappingByKitsuId(listed.kitsuId)?.anidb_id : null;
                if (listed && (!listedAnidb || !anidbEpisodeInfo?.anidbId || Number(listedAnidb) === Number(anidbEpisodeInfo.anidbId))) episodeId = `kitsu:${listed.kitsuId}:${listed.episodeNumber}`;
              }
            } else if (config.tvdbSeasonType === 'absolute') {
              const seasonalInfo = absoluteToSeasonalMap.get(episode.number);
              if (seasonalInfo) {
                const seasonalKitsuId = seasonToKitsuIdMap.get(seasonalInfo.seasonNumber);
                if (seasonalKitsuId) {
                  episodeId = `kitsu:${seasonalKitsuId}:${seasonalInfo.episodeNumber}`;
                }
              }
            }
          }
          else if((idProvider === 'mal' && (!config.mal?.useImdbIdForCatalogAndSearch || (prefersImdb && !imdbId))) || askedEpisodeIds === 'mal') {
            if ((config.tvdbSeasonType === 'default' || config.tvdbSeasonType === 'official')){
              const anidbEpisodeInfo = await resolveAnidbEpisodeFromTvdbEpisode(tvdbId, episode.seasonNumber, episode.number);
              if (anidbEpisodeInfo) {
                // Get MAL ID from AniDB ID using the existing idMapper
                const malMapping = await idMapper.getMappingByAnidbId(anidbEpisodeInfo.anidbId);
                if (malMapping?.mal_id) {
                  episodeId = `mal:${malMapping.mal_id}:${anidbEpisodeInfo.anidbEpisode}`;
                }
              }
              if (!episodeId) {
                const listed = idMapper.resolveKitsuEpisodeFromTvdbMapping(tvdbId, episode.seasonNumber, episode.number);
                const listedMapping = listed ? idMapper.getMappingByKitsuId(listed.kitsuId) : null;
                const sameAnidb = !listedMapping?.anidb_id || !anidbEpisodeInfo?.anidbId || Number(listedMapping.anidb_id) === Number(anidbEpisodeInfo.anidbId);
                if (listedMapping?.mal_id && sameAnidb) episodeId = `mal:${listedMapping.mal_id}:${listed.episodeNumber}`;
              }
            } else if (config.tvdbSeasonType === 'absolute') {
              const seasonalInfo = absoluteToSeasonalMap.get(episode.number);
              if (seasonalInfo) {
                const seasonalKitsuId = seasonToKitsuIdMap.get(seasonalInfo.seasonNumber);
                if (seasonalKitsuId) {
                  const seasonalMalId = await idMapper.getMappingByKitsuId(seasonalKitsuId)?.mal;
                  episodeId = `mal:${seasonalMalId}:${seasonalInfo.episodeNumber}`;
                }
              }
            }
          }
          if (!episodeId) {
            if(config.tvdbSeasonType === 'absolute'){
              if (imdbSeasonLayoutMap.size > 0){
                const seasonalInfo = imdbSeasonLayoutMap.get(episode.number);
                if (seasonalInfo) {
                  if(episode.absoluteNumber !=0){
                    episodeId = `${imdbId || `tvdb:${tvdbId}`}:${seasonalInfo.seasonNumber}:${seasonalInfo.episodeNumber}`
                  }else{
                    episodeId = `${imdbId || `tvdb:${tvdbId}`}:${episode.seasonNumber}:${seasonalInfo.episodeNumber}`
                  }
                  
                }
              }
            }
            if (!episodeId){
              episodeId =
                imdbEpisodeMap.get(`${episode.seasonNumber}:${episode.number}`) ||
                `${imdbId || `tvdb:${tvdbId}`}:${episode.seasonNumber}:${episode.number}`;
            }
            
          }
            
          return {
              id: episodeId,
              title: episode.name || `Episode ${episode.number}`,
              season: episode.seasonNumber,
              episode: episode.number,
              thumbnail: finalThumbnail,
              overview: episode.overview,
              released: releasedAt,
              available: isReleasedBy(releasedAt, nowMs),
              runtime: Utils.parseRunTime(episode.runtime),
              ...(episode.originalSeasonNumber != null ? { _tvdbSeason: episode.originalSeasonNumber } : {}),
              ...(isAnime && episode.id && !['default', 'official'].includes(config.tvdbSeasonType || 'default') ? { _tvdbEpisodeId: episode.id } : {}),
          };
        })
    );
  }
  
  // Fallback to IMDB logo if logo is still missing (should work for both includeVideos=true and false)
  if(!logoUrl && imdbId && await imdb.metahubImageExists(imdbId, 'logo')){
    logoUrl =  imdb.getLogoFromImdb(imdbId);
  }
 
  const tvdbReleaseInfo = Utils.buildReleaseInfo(
    tvdbShow.firstAired,
    tvdbShow.lastAired,
    tvdbShow.status?.name === 'Continuing'
  ) || year || "";

  let tmdbContentRatings = null;
  let tmdbKeywords;
  if (tmdbId) {
    try {
      const tmdbSeries = await moviedb.tvInfo({ id: String(tmdbId), append_to_response: 'content_ratings,keywords' }, config);
      tmdbKeywords = moviedb.keywordNamesOf(tmdbSeries);
      tmdbContentRatings = tmdbSeries?.content_ratings || null;
    } catch (e) {}
  }
  const certifications = buildCertificationMap({ tmdbTv: tmdbContentRatings, tvdbRatings: tvdbShow.contentRatings, tvdbContentType: 'tv' });
  const certification = certifications?.US ?? null;
  let links = Utils.buildLinks(imdbRating, imdbId, translatedName, 'series', tvdbShow.genres, tvdbCredits, language, castCount, userUUID, true, 'tvdb');
  if (!Array.isArray(links)) links = [];
  else links = [...links];
  links.push(...directorLinks, ...writerLinks);

  //console.log(tvdbShow.artworks?.find(a => a.type === 2)?.image);
  logger.debug(`[TvdbSeriesMeta] imdbId: ${imdbId}, stremioId: ${stremioId}`);
  const meta = {
    id: isAnime && !(prefersImdb && imdbId) ? stremioId : imdbId || stremioId,
    ...(prefersImdb && !imdbId ? { _awaitingImdb: true } : {}),
    type: 'series',
    _metaProvider: 'tvdb',
    keywords: tmdbKeywords,
    name: translatedName,
    imdb_id: imdbId,
    director: directors,
    writer: writers,
    slug: Utils.parseSlug('series', translatedName, imdbId, stremioId),
    genres: tvdbShow.genres?.map(g => g.name) || [],
    description: Utils.addMetaProviderAttribution(overview, 'TVDB', config),
    year: year,
    releaseInfo: tvdbReleaseInfo,
    released: tvdbShow.firstAired ? resolveReleaseTimestamp(tvdbShow.firstAired, { originCountry: tvdbShow.originalCountry, airsTime: tvdbShow.airsTime }) : null,
    runtime: Utils.parseRunTime(tvdbShow.averageRuntime),
    status: tvdbShow.status?.name,
    _stability: deriveStabilityStamp('tvdb', tvdbShow, 'series'),
    _completeness: { ...classifyTvdbLocalization(tvdbShow, langChain), langResolved },
    country: tvdbShow.originalCountry,
    _originalLanguage: tvdbShow.originalLanguage || null,
    imdbRating,
    poster: Utils.isPosterRatingEnabled(config) ? posterProxyUrl : poster,
    _rawPosterUrl: _rawPosterUrl,
    _providerArt: { poster: tvdbPosterUrl, background: tvdbBackgroundUrl, logo: tvdbLogoUrl, landscape: tvdbLandscapePosterUrl, anime: isAnime, policy: artPolicyOf(config) },
    background: background, 
    landscapePoster: landscapePosterUrl,
    logo: logoUrl,
    videos: videos,
    trailers: trailers,

    links: links,
    behaviorHints: { defaultVideoId: null, hasScheduledVideos: true },
    app_extras: { cast: Utils.parseCast(tvdbCredits, undefined, 'tvdb'), directors: directorDetails, writers: writerDetails, seasonPosters: seasonPosters, certifications, certification },
    ...tvdbSeriesDetails(tvdbShow),
    ...stampIds(allIds),
  };
  //console.log(Utils.parseCast(tmdbLikeCredits, castCount));
  return meta;
}

// Helper function to convert year to season number
function convertYearToSeason(episodes) {
  const seasonMap = new Map();
  const currentYear = new Date().getFullYear();
  
  // Group episodes by their "season" (which might be a year)
  const seasonGroups = new Map();
  episodes.forEach(episode => {
    const seasonKey = episode.season;
    if (!seasonGroups.has(seasonKey)) {
      seasonGroups.set(seasonKey, []);
    }
    seasonGroups.get(seasonKey).push(episode);
  });
  
  // Sort seasons chronologically by first episode air date
  const sortedSeasons = Array.from(seasonGroups.entries()).sort((a, b) => {
    const aFirstEpisode = a[1].sort((x, y) => new Date(x.airstamp) - new Date(y.airstamp))[0];
    const bFirstEpisode = b[1].sort((x, y) => new Date(x.airstamp) - new Date(y.airstamp))[0];
    return new Date(aFirstEpisode.airstamp) - new Date(bFirstEpisode.airstamp);
  });
  
  // Map years to sequential season numbers
  sortedSeasons.forEach(([originalSeason, episodes], index) => {
    const actualSeasonNumber = index + 1;
    seasonMap.set(originalSeason, actualSeasonNumber);
  });
  
  return seasonMap;
}

async function buildSeriesResponseFromTvmaze(stremioId, tvmazeShow, episodes, language, config, userUUID, enrichmentData = {}, isAnime = false, includeVideos = true) {
  const { allIds } = enrichmentData;
  const { name, premiered, image, summary, externals } = tvmazeShow;
  const imdbId = externals.imdb || allIds?.imdbId;
  const tmdbId = externals.themoviedb || allIds?.tmdbId;
  const tvdbId = externals.thetvdb || allIds?.tvdbId;
  const castCount = config.castCount;

  const tvmazePosterUrl = image?.original ? `${image.original}` : null;
  const tvmazeBackgroundUrl = image?.original ? `${image.original}` : null;
  const tvmazeLogoUrl = null;
  let poster, background, logoUrl, imdbRatingValue, landscapePosterUrl;
  
  const animeIdProviders = ['mal', 'anilist', 'kitsu', 'anidb'];
  // check if stremioId starts with one of the animeIdProviders
  if (isAnime && animeIdProviders.some(provider => stremioId.startsWith(provider))) {
    const artwork = await getAnimeArtwork(allIds, config, tvmazePosterUrl, tvmazeBackgroundUrl, 'series');
    poster = artwork.poster;
    background = artwork.background;
    logoUrl = artwork.logo;
    imdbRatingValue = artwork.imdbRatingValue;
    landscapePosterUrl = artwork.landscapePosterUrl;
  } else {
    [poster, background, logoUrl, imdbRatingValue, landscapePosterUrl] = await Promise.all([
      Utils.getSeriesPoster({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvmaze', fallbackPosterUrl: tvmazePosterUrl }, config),
      Utils.getSeriesBackground({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvmaze', fallbackBackgroundUrl: tvmazeBackgroundUrl }, config),
      Utils.getSeriesLogo({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvmaze', fallbackLogoUrl: tvmazeLogoUrl }, config),
      getImdbRating(imdbId, 'series'),
      Utils.getSeriesBackground({ tmdbId: tmdbId, tvdbId: tvdbId, imdbId: imdbId, metaProvider: 'tvmaze', fallbackBackgroundUrl: landscapePosterUrl }, config, true)
  ]);
  }
  const imdbRating = imdbRatingValue || "N/A";

  const tvmazeCredits = {
    cast: (tvmazeShow?._embedded?.cast || [])
      .map(c => ({
        name: c.person.name, character: c.character.name, photo: c.person.image?.medium
      }))
      .filter(c => c.name),
    crew: (tvmazeShow?._embedded?.cast || [])
      .filter(c => c.type === 'Creator')
      .map(c => ({
        name: c.person.name, job: 'Creator'
      }))
      .filter(c => c.name)
  };

  const producerLinks = (tvmazeShow?._embedded?.crew || []).filter(c => c.type === 'Executive Producer').map(d => ({
    name: d.person.name,
    category: 'Executive Producers',
    url: `stremio:///search?search=${d.person.name}`
  }));

  const writerLinks = (tvmazeShow?._embedded?.crew || []).filter(c => c.type === 'Creator').map(w => ({
    name: w.person.name,
    category: 'Writers',
    url: `stremio:///search?search=${w.person.name}`
  }));

  const producerDetails = (tvmazeShow?._embedded?.crew || []).filter(c => c.type === 'Executive Producer').map(d => ({
    name: d.person.name,
    character: d.person.name,
    photo: d.person.image?.medium
  }));

  const writerDetails = (tvmazeShow?._embedded?.crew || []).filter(c => c.type === 'Creator').map(w => ({
    name: w.person.name,
    character: w.person.name,
    photo: w.person.image?.medium
  })).filter(w => w.name);

  // Top Poster API only supports IMDb and TMDB IDs, not TVDB
  // Use IMDb or TMDB ID if available when Top Poster API is selected
  let posterProxyId = `tvdb:${tvdbId}`;
  if (config.posterRatingProvider === 'top' && (imdbId || tmdbId)) {
    posterProxyId = imdbId || `tmdb:${tmdbId}`;
  }
  const posterProxyUrl = Utils.buildPosterProxyUrl(host, 'series', posterProxyId, poster || '', language, config);
  const _rawPosterUrl = poster || `${host}/missing_poster.png`;
  let specialVideos = [];
  let videos = [];

  if(includeVideos){
    const nowMs = Date.now();
    let specialCount = 1;
    (episodes || []).filter(episode => episode.type.toLowerCase().includes('special')).forEach(episode => {
      const releasedAt = episode.airstamp ? new Date(episode.airstamp) : null;
      let thumbnailUrl;
      {
        const isUnaired = releasedAt && releasedAt.getTime() > nowMs;
        if (episode.image?.original) {
          thumbnailUrl = episode.image.original;
        } else if (isUnaired) {
          if (background) {
            thumbnailUrl = background;
          } else if (tvmazeShow.image?.original) {
            thumbnailUrl = tvmazeShow.image.original;
          } else {
            thumbnailUrl = null;
          }
        } else {
          thumbnailUrl = background || `${host}/missing_thumbnail.png`;
        }
      }

      let specialEpisode = {
        id: `${imdbId}:0:${specialCount}`,
        title: episode.name || `Episode ${specialCount}`,
        season: 0,
        episode: specialCount,
        thumbnail: thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
          ? `${process.env.HOST_NAME}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
          : thumbnailUrl,
        overview: episode.summary ? episode.summary.replace(/<[^>]*>?/gm, '') : '',
        released: releasedAt,
        available: isReleasedBy(releasedAt, nowMs),
        runtime: Utils.parseRunTime(episode.runtime),
      };
      specialCount++;
      specialVideos.push(specialEpisode);
    });

    // Convert years to season numbers if needed
    const seasonMap = convertYearToSeason(episodes || []);
    
    // Log season conversion for debugging
    if (seasonMap.size > 0) {
    logger.debug(`[TVmaze] Season conversion for ${stremioId}: ${JSON.stringify(Array.from(seasonMap.entries()))}`);
    }
    
    videos = (episodes || []).filter(episode => !episode.type.toLowerCase().includes('special')).map(episode => {
      const actualSeason = seasonMap.get(episode.season) || episode.season;
      const releasedAt = episode.airstamp ? new Date(episode.airstamp) : null;
      
      // Use Top Poster API for episode thumbnails if enabled (Premium feature)
      let thumbnailUrl;
      {
        const isUnaired = releasedAt && releasedAt.getTime() > nowMs;
        if (episode.image?.original) {
          thumbnailUrl = episode.image.original;
        } else if (isUnaired) {
          if (tvmazeShow.image?.original) {
            thumbnailUrl = tvmazeShow.image.original;
          } else if (background) {
            thumbnailUrl = background;
          } else {
            thumbnailUrl = null;
          }
        } else {
          thumbnailUrl = background || `${host}/missing_thumbnail.png`;
        }
      }

      return {
        id: `${imdbId}:${actualSeason}:${episode.number}`,
        title: episode.name || `Episode ${episode.number}`,
        season: actualSeason,
        episode: episode.number,
        thumbnail: thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
          ? `${process.env.HOST_NAME}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
          : thumbnailUrl,
        overview: episode.summary ? episode.summary.replace(/<[^>]*>?/gm, '') : '',
        released: releasedAt,
        available: isReleasedBy(releasedAt, nowMs),
        runtime: Utils.parseRunTime(episode.runtime),
      };
    });
  }

  let certifications = null;
  let tmdbKeywords;
  if(tmdbId){
    const seriesData = await moviedb.tvInfo({ id: tmdbId, language, append_to_response: "content_ratings,keywords" }, config);
    tmdbKeywords = moviedb.keywordNamesOf(seriesData);
    if (seriesData) certifications = buildCertificationMap({ tmdbTv: seriesData.content_ratings });
  }
  const certification = certifications?.US ?? null;
  videos = [... specialVideos, ... videos];
  if(!logoUrl && imdbId && await imdb.metahubImageExists(imdbId, 'logo')){
    logoUrl =  imdb.getLogoFromImdb(imdbId);
  }

  let links = [...Utils.buildLinks(imdbRating, imdbId, name, 'series', tvmazeShow.genres.map(g => ({ name: g })), tvmazeCredits, language, castCount, userUUID, false, 'tvmaze')];
  links.push(...producerLinks, ...writerLinks);

  const meta = {
    id: isAnime ? stremioId : imdbId || stremioId,
    type: 'series',
    _metaProvider: 'tvmaze',
    ...stampIds({ ...allIds, imdbId, tmdbId, tvdbId }),
    keywords: tmdbKeywords,
    name: name,
    imdb_id: imdbId,
    slug: Utils.parseSlug('series', name, stremioId),
    genres: tvmazeShow.genres || [],
    description: Utils.addMetaProviderAttribution(summary ? summary.replace(/<[^>]*>?/gm, '') : '', 'TVmaze', config),
    year: premiered ? premiered.substring(0, 4) : "",
    releaseInfo: Utils.parseYear(tvmazeShow.status, premiered, tvmazeShow.ended),
    released: premiered ? resolveReleaseTimestamp(premiered, { originCountry: tvmazeShow.network?.country?.code || tvmazeShow.webChannel?.country?.code, airsTime: tvmazeShow.schedule?.time }) : null,
    runtime: tvmazeShow.runtime ? Utils.parseRunTime(tvmazeShow.runtime) : Utils.parseRunTime(tvmazeShow.averageRuntime),
    status: tvmazeShow.status,
    _stability: deriveStabilityStamp('tvmaze', tvmazeShow, 'series'),
    country: tvmazeShow.network?.country?.name || null,
    imdbRating,
    poster: Utils.isPosterRatingEnabled(config) ? posterProxyUrl : poster, 
    _rawPosterUrl: _rawPosterUrl,
    _providerArt: { poster: tvmazePosterUrl, background: tvmazeBackgroundUrl, logo: tvmazeLogoUrl, landscape: null, anime: isAnime },
    background: background,
    landscapePoster: landscapePosterUrl,
    logo: processLogo(logoUrl), 
    videos,
    links: links,
    behaviorHints: { defaultVideoId: null, hasScheduledVideos: true },
    app_extras: { cast: Utils.parseCast(tvmazeCredits, undefined, 'tvmaze'), producers: producerDetails, writers: writerDetails, certifications, certification },
    ...tvmazeDetails(tvmazeShow),
  };

  return meta;
}


async function buildAnimeResponse(stremioId, malData, language, characterData, episodeData, config, userUUID, enrichmentData = {}) {
  try {
    const { mapping, bestBackgroundUrl, bestLandscapePosterUrl } = enrichmentData;
    const stremioType = malData.type?.toLowerCase() === 'movie' ? 'movie' : 'series';
    const keywordsPending = moviedb.titleKeywordNames(mapping?.tmdbId, stremioType, config);
    const imdbId = mapping?.imdbId;
    const kitsuId = mapping?.kitsuId;
    const imdbRating = (imdbId ? await getImdbRating(imdbId, stremioType) : "N/A") || "N/A";
    const castCount = config.castCount;  
    let videos = [];
    const seriesId = `mal:${malData.mal_id}`;
    
    let idProvider = config.providers?.anime_id_provider || 'kitsu';
    if (idProvider === 'retain') {
      if (stremioId.startsWith('mal:')) idProvider = 'mal';
      else if (stremioId.startsWith('kitsu:')) idProvider = 'kitsu';
      else if (stremioId.startsWith('tt')) idProvider = 'imdb';
      else idProvider = 'kitsu';
    }

    const posterUrl = malData.images?.jpg?.large_image_url;

    // Use AniList poster if available and configured
    let finalPosterUrl = enrichmentData.bestPosterUrl || posterUrl; 
    const _rawPosterUrl = finalPosterUrl;
    // Check if poster rating is enabled (RPDB or Top Poster API)
    if (Utils.isPosterRatingEnabled(config) && mapping && stremioType !== 'movie') {
      const tvdbId = mapping.tvdbId;
      const tmdbId = mapping.tmdbId;
      const imdbId = mapping.imdbId;
      let proxyId = null;
      let proxyType = stremioType;

      if (tvdbId) {
        proxyId = `tvdb:${tvdbId}`;
      } else if (tmdbId || imdbId) {
        proxyId = tmdbId ? `tmdb:${tmdbId}` : `imdb:${imdbId}`; 
      }

      if (proxyId) {
        finalPosterUrl = Utils.buildPosterProxyUrl(host, proxyType, proxyId, posterUrl, language, config);
      logger.debug(`[buildAnimeResponse] Constructed Poster Rating Proxy URL: ${finalPosterUrl}`);
      }
    }
    
    
    // MAL has no episode list for some older titles but still knows the count.
    if (stremioType === 'series' && malData.status === 'Finished Airing' && (!episodeData || episodeData.length === 0) && Number(malData.episodes) > 0) {
      const aired = malData.aired?.from || null;
      episodeData = Array.from({ length: Number(malData.episodes) }, (_, i) => ({ mal_id: i + 1, title: null, synopsis: '', aired }));
    }
    if (stremioType === 'series' && malData.status === 'Finished Airing' && Number(malData.episodes) > 0 && episodeData?.length > Number(malData.episodes)) {
      episodeData = episodeData.filter((ep) => Number(ep.mal_id) <= Number(malData.episodes));
    }

    // Process episodes while API calls are running
    const premiered = Date.parse(malData.aired?.from || '') <= Date.now();
    if (stremioType === 'series' && (malData.status !== 'Not yet aired' || premiered) && episodeData && episodeData.length > 0) {      // Filter episodes once
      

      let tmdbThumbnailMap = new Map(); // Map of "season:episode" -> thumbnail URL
      let tmdbSeasonPosterMap = new Map(); // Map of season -> season poster url
      let tmdbAirDateMap = new Map(); // Map of "season:episode" -> air_date
      let tmdbEpisodeMap = new Map(); // Map of kitsuEpisodeNumber -> tmdbEpisode
      let tmdbEpisodeTitleMap = new Map(); // Map of "season:episode" -> episode title
      let tmdbEpisodeOverviewMap = new Map(); // Map of "season:episode" -> episode overview
      const mapping = idMapper.getMappingByKitsuId(kitsuId);
      
      if (mapping?.themoviedb_id && kitsuId) {
        try {
          // Resolve all TMDB episodes and group by season for bulk fetching
          const seasonSet = new Set();
          const episodeNumbers = episodeData.map(ep => ep.mal_id);
          tmdbEpisodeMap = await idMapper.resolveTmdbEpisodesFromKitsu(kitsuId, episodeNumbers, config);

          for (const tmdbEpisode of tmdbEpisodeMap.values()) {
            if (tmdbEpisode && tmdbEpisode.tmdbId) {
              seasonSet.add(tmdbEpisode.seasonNumber);
            }
          }
          
          // Fetch TMDB season details in bulk if we have resolved episodes
          if (tmdbEpisodeMap.size > 0 && seasonSet.size > 0) {
            try {
              const tmdbId = mapping.themoviedb_id;
              const language = config.language || 'en-US';
              const seasonsArray = Array.from(seasonSet).sort((a, b) => a - b);

              // Create season objects for genSeasonsString and chunk the requests
              const seasonObjects = seasonsArray.map(s => ({ season_number: s }));
              const seasonChunks = Utils.genSeasonsString(seasonObjects);

              const seasonPromises = seasonChunks.map(chunk => moviedb.tvInfo({ 
                id: tmdbId, 
                language, 
                append_to_response: chunk
              }, config));

              const seasonResponses = await Promise.all(seasonPromises);

              const combinedResponse = seasonResponses.reduce((acc, res) => ({ ...acc, ...res }), {});
              
              seasonsArray.forEach(seasonNum => {
                const seasonKey = `season/${seasonNum}`;
                const seasonData = combinedResponse[seasonKey];
                if (seasonData && seasonData.episodes) {
                  seasonData.episodes.forEach(tmdbEp => {
                    const key = `${seasonNum}:${tmdbEp.episode_number}`;
                    if (tmdbEp.still_path) {
                      tmdbThumbnailMap.set(key, `https://image.tmdb.org/t/p/w500${tmdbEp.still_path}`);
                    }
                    if (tmdbEp.air_date) {
                      tmdbAirDateMap.set(key, tmdbEp.air_date);
                    }
                    if (tmdbEp.name) {
                      tmdbEpisodeTitleMap.set(key, tmdbEp.name);
                    }
                    if (tmdbEp.overview) {
                      tmdbEpisodeOverviewMap.set(key, tmdbEp.overview);
                    }
                  });
                  // store season poster for fallback on unaired episodes
                  if (seasonData.poster_path) {
                    tmdbSeasonPosterMap.set(seasonNum, `https://image.tmdb.org/t/p/w500${seasonData.poster_path}`);
                  }
                }
              });
            } catch (error) {
              logger.debug(`[buildKitsuAnimeResponse] Failed to fetch TMDB season thumbnails: ${error.message}`);
            }
          }
        } catch (error) {
          logger.debug(`[buildKitsuAnimeResponse] Failed to resolve TMDB episodes: ${error.message}`);
        }
      }
      
      // Process episodes with enhancement data        
      const nowMs = Date.now();
      videos = (episodeData || []).map(ep => {
        let episodeId = `${seriesId}:${ep.mal_id}`;
        if (idProvider === 'kitsu' && kitsuId) {
          episodeId = `kitsu:${kitsuId}:${ep.mal_id}`;
        } else if (idProvider === 'imdb' && (imdbId || kitsuId)) {
          episodeId = `kitsu:${kitsuId}:${ep.mal_id}`;
        } 
        
        let thumbnailUrl = null;
        let episodeTitle = ep.title;
        let episodeSynopsis = ep.synopsis;
        const tmdbEpisode = tmdbEpisodeMap.get(ep.mal_id);
        let airDate = ep.airdate || ep.aired;
        let key = tmdbEpisode ? `${tmdbEpisode.seasonNumber}:${tmdbEpisode.episodeNumber}` : null;

        if (!airDate && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          airDate = tmdbAirDateMap.get(key);
        }
        else if (!airDate && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB air date for Kitsu ${kitsuId} Ep ${ep.mal_id} because mapping is franchise fallback`);
        }
        const releasedAt = airDate
          ? resolveReleaseTimestamp(airDate, { originCountry: 'jp' })
          : null;

        if (!thumbnailUrl && tmdbEpisode) {
          const tmdbThumbnail = tmdbThumbnailMap.get(key);
          if (tmdbThumbnail) {
            thumbnailUrl = tmdbThumbnail;
          }
        }
        // If still no thumbnail: treat unaired (upcoming) episodes specially and fallback to season poster -> background -> null
        if (!thumbnailUrl) {
          const isUnaired = !releasedAt || releasedAt.getTime() > nowMs;
          if (isUnaired) {
            if (bestBackgroundUrl) {
              logger.debug(`[buildAnimeResponse] Using series background as fallback thumbnail for upcoming Kitsu ${kitsuId} Ep ${ep.mal_id}`);
              thumbnailUrl = bestBackgroundUrl;
            }
            else if (tmdbEpisode && !tmdbEpisode.isFranchiseFallback && tmdbSeasonPosterMap.size > 0) {
              const seasonPoster = tmdbSeasonPosterMap.get(tmdbEpisode.seasonNumber);
              if (seasonPoster) {
                thumbnailUrl = seasonPoster;
              }
            }
            else {
              thumbnailUrl = null;
            }
          } else {
            thumbnailUrl = bestBackgroundUrl || `${host}/missing_thumbnail.png`;
          }
        }
        
        if(!episodeTitle && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          episodeTitle = tmdbEpisodeTitleMap.get(key);
        } else if (!episodeTitle && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB title fallback for Kitsu ${kitsuId} Ep ${ep.mal_id} because mapping is franchise fallback`);
        }
        episodeTitle = episodeTitle || `Episode ${ep.mal_id}`;

        if(!episodeSynopsis && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          episodeSynopsis = tmdbEpisodeOverviewMap.get(key);
        } else if (!episodeSynopsis && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB overview fallback for Kitsu ${kitsuId} Ep ${ep.mal_id} because mapping is franchise fallback`);
        }
        episodeSynopsis = episodeSynopsis || ep.synopsis || '';
        const finalThumbnail = thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
          ? `${host}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
          : thumbnailUrl;

        return {
          id: episodeId,
          title: episodeTitle,
          season: 1,
          episode: ep.mal_id,
          released: releasedAt,
          thumbnail: finalThumbnail || (isReleasedBy(releasedAt, nowMs) ? `${host}/missing_thumbnail.png` : null),
          available: isReleasedBy(releasedAt, nowMs),
          overview: episodeSynopsis,
          isFiller: ep.filler,
          isRecap: ep.recap,
          runtime: Utils.parseRunTime(malData.duration)
        };
      });
      
      
      // Special processing for IMDB provider with season info
      if (idProvider === 'imdb') {
        try {
          const enrichedVideos = await idMapper.enrichMalEpisodes(videos, kitsuId, false);
          if (enrichedVideos && Array.isArray(enrichedVideos) && enrichedVideos.length > 0) {
            videos = enrichedVideos;
            syncVideoAvailabilityFromReleased(videos, nowMs);
            videos.forEach(ep => {
              ep.runtime = Utils.parseRunTime(malData.duration);
            });
            logger.debug(`[getMeta] Successfully enriched ${enrichedVideos.length} episodes with IMDB data`);
          } else if (enrichedVideos === null) {
            logger.debug(`[getMeta] No IMDB enrichment available for kitsuId ${kitsuId}, using original videos`);
          } else {
            logger.warn(`[getMeta] enrichMalEpisodes returned invalid data: ${JSON.stringify(enrichedVideos)}`);
          }
        } catch (error) {
          logger.error(`[getMeta] Error enriching MAL episodes: ${error.message}`);
          // Keep original videos if enrichment fails
        }
      }  
    }
    logger.debug(`[getMeta] Videos length: ${videos.length}`);

    videos = videos.filter(ep => {
      if (config.mal?.skipFiller && ep.isFiller) return false;
      if (config.mal?.skipRecap && ep.isRecap) return false;
      return true;
    });

    // Optimize cast processing with pre-computed replacements
    const cast = (characterData || [])
        .map(charEntry => {
          const voiceActor = charEntry.voice_actors.find(va => va.language === 'Japanese');
          if (!voiceActor) return null;
          return {
            name: voiceActor.person.name.replace(",", ""),
            photo: voiceActor.person.images.jpg.image_url,
            character: charEntry.character.name.replace(",", ""),
          };
        })
      .filter(Boolean);

    const tmdbLikeCredits = {
      cast,
      crew: []
    };

    // Optimize trailer processing
    const trailers = [];
    if (malData.trailer?.youtube_id) {
      const trailerTitle = malData.title_english || malData.title;
      trailers.push({
        source: malData.trailer.youtube_id,
        type: "Trailer",
        name: trailerTitle
      });
    }

    // Build links efficiently
    const links = [];
    if (imdbId) {
      links.push(Utils.parseImdbLink(imdbRating, imdbId));
      links.push(Utils.parseShareLink(malData.title, imdbId, stremioType));
    }
    links.push(...Utils.parseAnimeGenreLink(malData.genres?.map(g => g.name), stremioType, userUUID));
    links.push(...Utils.parseAnimeCreditsLink(characterData, userUUID, castCount));
    links.push(...Utils.parseAnimeRelationsLink(malData.relations, stremioType, userUUID));

    let watchProviders = malData.streaming;
 
    // Build releaseInfo in format "first_year-last_year" or "first_year-" for ongoing series
    let malReleaseInfo = malData.year || (malData.aired?.from ? malData.aired.from.substring(0, 4) : "");
    if (stremioType === 'series' && malData.aired) {
      const firstYear = malData.aired.from ? malData.aired.from.substring(0, 4) : "";
      if (firstYear) {
        const isOngoing = malData.status === 'Currently Airing' || !malData.aired.to;
        
        if (isOngoing) {
          malReleaseInfo = `${firstYear}-`;
        } else if (malData.aired.to) {
          const lastYear = malData.aired.to.substring(0, 4);
          malReleaseInfo = firstYear === lastYear ? firstYear : `${firstYear}-${lastYear}`;
        }
      }
    }
    const malCertification = Utils.malRatingToCertification(malData.rating);
    if(malData.rating && !malCertification && config.displayAgeRating){
      const ageRatingLink = {
        name: malData.rating,
        category: 'Genres',
        url: imdbId ? `https://www.imdb.com/title/${imdbId}/parentalguide/` : `https://myanimelist.net/anime/${malData.mal_id}`
      };
      links.unshift(ageRatingLink);
    }

    const meta = {
      id: stremioId,
      type: stremioType,
      _metaProvider: 'mal',
      ...stampIds(mapping),
      keywords: await keywordsPending,
      description: Utils.addMetaProviderAttribution(malData.synopsis, 'MAL', config),
      name: malData.title_english || malData.title,
      imdb_id: imdbId,
      mal_id: malData.mal_id,
      slug: Utils.parseSlug('series', malData.title_english || malData.title, imdbId, malData.mal_id),
      genres: malData.genres?.map(g => g.name) || [],
      year: malData.year || malData.aired?.from?.substring(0, 4),
      released: (malData.aired?.from || malData.start_date) ? resolveReleaseTimestamp(malData.aired?.from || malData.start_date, { originCountry: 'jp' }) : null,
      runtime: Utils.parseRunTime(malData.duration),
      status: malData.status,
      _stability: deriveStabilityStamp('mal', malData, 'series'),
      imdbRating,
      poster: finalPosterUrl,
      _rawPosterUrl: _rawPosterUrl,
      _providerArt: { poster: malData.images?.jpg?.large_image_url, background: malData.images?.jpg?.large_image_url, anime: true },
      background: bestBackgroundUrl,
      landscapePoster: bestLandscapePosterUrl,
      logo: enrichmentData.bestLogoUrl,
      links: links.filter(Boolean),
      trailers: trailers,

      releaseInfo: malReleaseInfo,
      director: [],
      writers: [],
      behaviorHints: {
        defaultVideoId: (stremioType === 'movie' || (malData.type?.toLowerCase() === 'tv special' && (episodeData === null || episodeData?.length == 0))) ? ((kitsuId && idProvider === 'kitsu') ? `kitsu:${kitsuId}` : (imdbId && idProvider === 'imdb') ? imdbId : stremioId) : null,
        hasScheduledVideos: stremioType === 'series',
      },
      videos: videos,
      app_extras: {
        cast: Utils.parseCast(tmdbLikeCredits, undefined, 'mal'),
        director: [],
        writers: [],
        watchProviders: watchProviders,
        ...(malCertification ? { certification: malCertification, certificationLocal: malData.rating } : {})
      },
      ...jikanDetails(malData),
    };

    return meta;

  } catch (err) {
    logger.error(`Error processing MAL ID ${malData?.mal_id}: ${err?.message || err}`);
    return null;
  }
}


async function buildKitsuAnimeResponse(stremioId, kitsuData, genres, includeObject, episodeData, config, userUUID, enrichmentData = {}) {
  try {
    const { mapping, bestBackgroundUrl, bestPosterUrl, bestLogoUrl, bestLandscapePosterUrl } = enrichmentData

    const stremioType =
      kitsuData.attributes.subtype?.toLowerCase() === 'movie' ? 'movie' : 'series'
    const keywordsPending = moviedb.titleKeywordNames(mapping?.tmdbId, stremioType, config);

    let relationships = includeObject?.filter(item => item.type === 'mediaRelationships' && ['prequel', 'sequel'].some(role => item.attributes?.role.toLowerCase().includes(role)) && item.relationships?.destination?.data?.type === 'anime') || [];

    const imdbId = mapping?.imdbId
    const malId = mapping?.malId
    const seriesId = `kitsu:${kitsuData.id}`
    
    let idProvider = config.providers?.anime_id_provider || 'kitsu'
    if (idProvider === 'retain') {
      if (stremioId.startsWith('mal:')) idProvider = 'mal';
      else if (stremioId.startsWith('kitsu:')) idProvider = 'kitsu';
      else if (stremioId.startsWith('tt')) idProvider = 'imdb';
      else idProvider = 'kitsu';
    }
    const _rawPosterUrl = bestPosterUrl || `${config.host}/missing_poster.png`;

    let kitsuReleaseInfo = kitsuData.attributes.startDate ? kitsuData.attributes.startDate.substring(0, 4) : null;
    if (stremioType === 'series' && kitsuData.attributes.startDate) {
      const firstYear = kitsuData.attributes.startDate ? kitsuData.attributes.startDate.substring(0, 4) : "";
      if (firstYear) {
        const isOngoing = kitsuData.attributes.status === 'current' || !kitsuData.attributes.endDate;
        
        if (isOngoing) {
          kitsuReleaseInfo = `${firstYear}-`;
        } else if (kitsuData.attributes.endDate) {
          const lastYear = kitsuData.attributes.endDate.substring(0, 4);
          kitsuReleaseInfo = firstYear === lastYear ? firstYear : `${firstYear}-${lastYear}`;
        }
      }
    }
    const imdbRating = (imdbId ? await getImdbRating(imdbId, stremioType) : "N/A") || "N/A";
    const kitsuTitle = Utils.getKitsuLocalizedTitle(kitsuData.attributes.titles, config.language) || kitsuData.attributes.canonicalTitle;
    const links = [];
    if (imdbId) {
      links.push(Utils.parseImdbLink(imdbRating, imdbId));
      links.push(Utils.parseShareLink(kitsuTitle, imdbId, stremioType));
    }

    links.push(...Utils.parseAnimeGenreLink(genres, stremioType, userUUID));
    const relatedLinks = relationships.map(relationship => {
      const relationshipData = includeObject?.find(item => item.id === relationship.relationships?.destination?.data?.id);
      if (!relationshipData) {
        return null;
      }
      return {
        name: Utils.getKitsuLocalizedTitle(relationshipData?.attributes?.titles, config.language) || relationshipData?.attributes?.canonicalTitle,
        category: relationship.attributes?.role,
        url: `stremio:///detail/series/kitsu:${relationshipData?.id}`
      }
    });
    links.push(...relatedLinks.filter(Boolean));
    // Kitsu leaves ageRating empty on most recent seasonal anime; MAL rates them.
    let kitsuCertification = kitsuData.attributes.ageRating || null;
    const certMalId = malId || (String(stremioId).startsWith('mal:') ? String(stremioId).slice(4) : null);
    if (!kitsuCertification && certMalId) {
      try {
        const malDetails = await jikan.getAnimeDetailsCached(certMalId);
        kitsuCertification = Utils.malRatingToCertification(malDetails?.rating) || null;
      } catch (error) {
        logger.debug(`Could not read a MAL rating for kitsu:${kitsuData.id}: ${error.message}`);
      }
    }

    if(kitsuCertification && config.displayAgeRating){
      const ageRatingLink = {
        name: kitsuCertification,
        category: 'Genres',
        url: imdbId ? `https://www.imdb.com/title/${imdbId}/parentalguide/` : `https://kitsu.app/anime/${kitsuData.attributes.slug}`
      };
      links.unshift(ageRatingLink);
    }

    // 🔹 base meta object
    const meta = {
      id: stremioId,
      type: stremioType,
      _metaProvider: 'kitsu',
      ...stampIds(mapping),
      keywords: await keywordsPending,
      imdb_id: imdbId,
      name: kitsuTitle,
      description: Utils.addMetaProviderAttribution(
        kitsuData.attributes.synopsis || kitsuData.attributes.description || '',
        'KITSU',
        config
      ),
      genres,
      year: kitsuData.attributes.startDate
        ? kitsuData.attributes.startDate.substring(0, 4) : null,
      released: kitsuData.attributes.startDate
        ? resolveReleaseTimestamp(kitsuData.attributes.startDate, { originCountry: 'jp' })
        : null,
      releaseInfo: kitsuReleaseInfo,
      runtime: Utils.parseRunTime(kitsuData.attributes.episodeLength),
      status: kitsuData.attributes.status || 'unknown',
      _stability: deriveStabilityStamp('kitsu', kitsuData.attributes, 'series'),
      imdbRating: imdbRating,
      poster:
        bestPosterUrl ||
        kitsuData.attributes.posterImage?.original ||
        `${config.host}/missing_poster.png`,
      _rawPosterUrl: _rawPosterUrl,
      _providerArt: { poster: kitsuData.attributes?.posterImage?.original, background: kitsuData.attributes?.coverImage?.original, anime: true },
      background:
        bestBackgroundUrl ||
        kitsuData.attributes.coverImage?.original,
      landscapePoster: bestLandscapePosterUrl,
      logo: bestLogoUrl,
      links: links,
      trailers: [],
      trailerStreams: [],
      director: [],
      writers: [],
      behaviorHints: {
        defaultVideoId: stremioType === 'movie' ? stremioId : null,
        hasScheduledVideos: stremioType === 'series'
      },
      videos: [],
      app_extras: {
        cast: [],
        director: [],
        writers: [],
        watchProviders: [],
        certification: kitsuCertification
      }
    }

    // 🔹 episodes for series
    if (stremioType === 'series' && Array.isArray(episodeData) && episodeData.length > 0) {
      let tmdbThumbnailMap = new Map(); // Map of "season:episode" -> thumbnail URL
      let tmdbSeasonPosterMap = new Map(); // Map of season -> season poster url
      let tmdbAirDateMap = new Map(); // Map of "season:episode" -> air_date
      let tmdbEpisodeMap = new Map(); // Map of kitsuEpisodeNumber -> tmdbEpisode
      let tmdbEpisodeTitleMap = new Map(); // Map of "season:episode" -> episode title
      let tmdbEpisodeOverviewMap = new Map(); // Map of "season:episode" -> episode overview
      const mapping = idMapper.getMappingByKitsuId(kitsuData.id);
      
      if (mapping?.themoviedb_id) {
        try {
          // Resolve all TMDB episodes and group by season for bulk fetching
          const seasonSet = new Set();
          const episodeNumbers = episodeData.map(item => item.attributes.number);
          tmdbEpisodeMap = await idMapper.resolveTmdbEpisodesFromKitsu(kitsuData.id, episodeNumbers, config);

          for (const tmdbEpisode of tmdbEpisodeMap.values()) {
            if (tmdbEpisode && tmdbEpisode.tmdbId) {
              seasonSet.add(tmdbEpisode.seasonNumber);
            }
          }
          
          // Fetch TMDB season details in bulk if we have resolved episodes
          if (tmdbEpisodeMap.size > 0 && seasonSet.size > 0) {
            try {
              const tmdbId = mapping.themoviedb_id;
              const language = config.language || 'en-US';
              const seasonsArray = Array.from(seasonSet).sort((a, b) => a - b);

              // Create season objects for genSeasonsString and chunk the requests
              const seasonObjects = seasonsArray.map(s => ({ season_number: s }));
              const seasonChunks = Utils.genSeasonsString(seasonObjects);

              const seasonPromises = seasonChunks.map(chunk => moviedb.tvInfo({ 
                id: tmdbId, 
                language, 
                append_to_response: chunk
              }, config));

              const seasonResponses = await Promise.all(seasonPromises);

              const combinedResponse = seasonResponses.reduce((acc, res) => ({ ...acc, ...res }), {});
              
              seasonsArray.forEach(seasonNum => {
                const seasonKey = `season/${seasonNum}`;
                const seasonData = combinedResponse[seasonKey];
                if (seasonData && seasonData.episodes) {
                  seasonData.episodes.forEach(tmdbEp => {
                    const key = `${seasonNum}:${tmdbEp.episode_number}`;
                    if (tmdbEp.still_path) {
                      tmdbThumbnailMap.set(key, `https://image.tmdb.org/t/p/w500${tmdbEp.still_path}`);
                    }
                    if (tmdbEp.air_date) {
                      tmdbAirDateMap.set(key, tmdbEp.air_date);
                    }
                    if (tmdbEp.name) {
                      tmdbEpisodeTitleMap.set(key, tmdbEp.name);
                    }
                    if (tmdbEp.overview) {
                      tmdbEpisodeOverviewMap.set(key, tmdbEp.overview);
                    }
                  });
                  // store season poster for fallback on unaired episodes
                  if (seasonData.poster_path) {
                    tmdbSeasonPosterMap.set(seasonNum, `https://image.tmdb.org/t/p/w500${seasonData.poster_path}`);
                  }
                }
              });
            } catch (error) {
              logger.debug(`[buildKitsuAnimeResponse] Failed to fetch TMDB season thumbnails: ${error.message}`);
            }
          }
        } catch (error) {
          logger.debug(`[buildKitsuAnimeResponse] Failed to resolve TMDB episodes: ${error.message}`);
        }
      }
      
      const nowMs = Date.now();
      meta.videos = await Promise.all(episodeData.map(async (item) => {
        const ep = item.attributes;
        let episodeId = `${seriesId}:${ep.number}`
        if (idProvider === 'mal' && malId) {
          episodeId = `mal:${malId}:${ep.number}`
        }
        
        let thumbnailUrl = ep.thumbnail?.original || null;
        const tmdbEpisode = tmdbEpisodeMap.get(ep.number);
        let airDate = ep.airdate;
        let key = tmdbEpisode ? `${tmdbEpisode.seasonNumber}:${tmdbEpisode.episodeNumber}` : null;

        if (!airDate && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          airDate = tmdbAirDateMap.get(key);
        }
        else if (!airDate && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB air date for Kitsu ${kitsuData.id} Ep ${ep.number} because mapping is franchise fallback`);
        }
        const releasedAt = airDate
          ? resolveReleaseTimestamp(airDate, { originCountry: 'jp' })
          : null;

        if (!thumbnailUrl && tmdbEpisode) {
          const tmdbThumbnail = tmdbThumbnailMap.get(key);
          if (tmdbThumbnail) {
            thumbnailUrl = tmdbThumbnail;
          }
        }
        // If still no thumbnail: treat unaired (upcoming) episodes specially and fallback to season poster -> background -> null
        if (!thumbnailUrl) {
          const isUnaired = !releasedAt || releasedAt.getTime() > nowMs;
          if (isUnaired) {
            if (bestBackgroundUrl) {
              logger.debug(`[buildKitsuAnimeResponse] Using series background as fallback thumbnail for upcoming Kitsu ${kitsuData.id} Ep ${ep.number}`);
              thumbnailUrl = bestBackgroundUrl;
            }
            else if (tmdbEpisode && !tmdbEpisode.isFranchiseFallback && tmdbSeasonPosterMap.size > 0) {
              const seasonPoster = tmdbSeasonPosterMap.get(tmdbEpisode.seasonNumber);
              if (seasonPoster) {
                thumbnailUrl = seasonPoster;
              }
            }
            else {
              thumbnailUrl = null;
            }
          } else {
              thumbnailUrl = bestBackgroundUrl || `${host}/missing_thumbnail.png`;
          }
        }
        
        let episodeTitle = ep.canonicalTitle || ep.title;
        if(!episodeTitle && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          episodeTitle = tmdbEpisodeTitleMap.get(key);
        } else if (!episodeTitle && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB title fallback for Kitsu ${kitsuData.id} Ep ${ep.number} because mapping is franchise fallback`);
        }
        episodeTitle = episodeTitle || `Episode ${ep.number || ep.id}`;
        let episodeOverview = ep.synopsis || '';
        if(!episodeOverview && tmdbEpisode && key && !tmdbEpisode.isFranchiseFallback) {
          episodeOverview = tmdbEpisodeOverviewMap.get(key);
        } else if (!episodeOverview && tmdbEpisode && key && tmdbEpisode.isFranchiseFallback) {
          logger.debug(`[buildKitsuAnimeResponse] Skipping TMDB overview fallback for Kitsu ${kitsuData.id} Ep ${ep.number} because mapping is franchise fallback`);
        }
        episodeOverview = episodeOverview || ep.synopsis || '';
        const finalThumbnail = thumbnailUrl && config.blurThumbs && thumbnailUrl !== `${host}/missing_thumbnail.png`
          ? `${host}/api/image/blur?url=${encodeURIComponent(thumbnailUrl)}`
          : thumbnailUrl;

        return {
          id: episodeId,
          title: episodeTitle,
          released: releasedAt,
          overview: episodeOverview,
          thumbnail: finalThumbnail || (isReleasedBy(releasedAt, nowMs) ? `${host}/missing_thumbnail.png` : null),
          season: 1,
          episode: ep.number,
          available: isReleasedBy(releasedAt, nowMs),
          runtime: Utils.parseRunTime(ep.length)
        }
      }))

      // Enrich episodes with IMDb data if mapping exists
      if (imdbId && idProvider === 'imdb') {
        try {
          const enrichedVideos = await idMapper.enrichMalEpisodes(meta.videos, kitsuData.id, false);
          if (enrichedVideos && Array.isArray(enrichedVideos) && enrichedVideos.length > 0) {
            meta.videos = enrichedVideos;
            syncVideoAvailabilityFromReleased(meta.videos, nowMs);
            logger.debug(`[buildKitsuAnimeResponse] Successfully enriched ${enrichedVideos.length} episodes with IMDB data (preserving original IDs)`);
          } else if (enrichedVideos === null) {
            logger.debug(`[buildKitsuAnimeResponse] No IMDB enrichment available for kitsuId ${kitsuData.id}, using original videos`);
          } else {
            logger.warn(`[buildKitsuAnimeResponse] enrichMalEpisodes returned invalid data: ${JSON.stringify(enrichedVideos)}`);
          }
        } catch (error) {
          logger.error(`[buildKitsuAnimeResponse] Error enriching episodes: ${error.message}`);
          // Keep original videos if enrichment fails
        }
      }
    }

    return meta
  } catch (err) {
    logger.error(
      `Error processing Kitsu ID ${kitsuData?.id}: ${err?.message || err}`
    )
    return null
  }
}

module.exports = { getMeta, resolveArtworkForProfile, fetchTmdbDetails, tmdbLocalizedText };
