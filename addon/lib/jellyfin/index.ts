// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import express from 'express';
import { LRUCache } from 'lru-cache';
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { tmdbBackdropSize, tmdbLandscapeSize, tmdbLogoSize, tmdbPosterSize } from '../../utils/tmdbImageSize';
import { mapWithConcurrency } from '../../utils/concurrency';
import { sendJson } from '../../utils/sendJsonText';
import { hasAgeRatingCap } from '../../utils/ageRating';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';
import {
  attachJellyfinContext,
  clientInfo,
  extractToken,
  loadConfig,
  requireAuth,
  serverIdFor,
  runWithClient,
  clientHasOwnWatchlist,
  clientListed,
} from './context';
import { mintToken, readToken, revokeToken } from './tokens';
import { clientAddress } from '../authRoutes';
import { ownPageAddressLimit } from './ownPage';
import { approveOwnDevice, cancelInvite, choosePassword, invitePerson, openJoin, ownPasswordOpens, ownSignIns, removeOwnSignIn } from './ownSignIn';
import { admitPlaySession, issuePlaySession, PLAYBACK_PATHS, playSessionAsked, SUBTITLE_PATHS, VIDEO_PATHS } from './playSessions';
import { pinOpens, splitSecret } from './pins';
import {
  EMPTY_USER_DATA,
  collectionFolder,
  itemList,
  extensionInfo,
  publicSystemInfo,
  sessionInfo,
  systemInfo,
  userDto,
  SERVER_NAME,
  namedItem,
  rootFolder,
  rootFolderId,
  isRootParent,
  yearItemId,
  imageInfos,
  parseYear,
  lookupByName,
  userConfiguration,
} from './dto';
import { buildViews, catalogView, collectionTypeFor, findCatalogByViewId, getCatalogs, getSearchableCatalogs, isBoxSetCatalog, isBrowsable, requiresGenre, rowFor } from './views';
import { decodeJellyfinId, decodeLiveId, encodeProgramId, type Descriptor } from './ids';
import { liveDevices, onDeviceBack, onDeviceGone, provideSessions, pushToDevice, rememberTokenDevice, saveCapabilities, sendToDevice } from './socket';
import redis from '../redisClient';
import { createRedisStore } from './syncplay/store';
import { noteDefaultSource, noteGroupPlaying, preferGroupRelease, recordedDefaultFirst } from './syncplay/releases';
import { deviceBack, deviceGone, leaveOnLogout, memberFor, registerSyncPlay, registerSyncPlayPublic, startSweep, type SyncPlayDeps } from './syncplay/routes';
import { artTag, imageTag, isWideTag } from './imageTags';
import { ANIME_TAG, buildEpisodes, buildEpisodesOf, episodeIdOf, episodeVideos, buildSeasons, withSeasonAnimeIds, fetchCatalogPage, fetchMeta, fetchWindow, servedOrder, filterByIncludeTypes, holdsFilmsAndShows, typesNarrowNothing, hasWantedTag, isAnimeCatalogType, sortItems, wantedTags, includeTypesFilter, listFilterKey, officialRatingOf, buildEpisode, findEpisodeVideo, knownCatalogLength, metaToBaseItem, pageChildren, pageEpisodes, ratingFields, recallArt, recallImages, rememberImages, rememberListedArt, followsTag, hasArt, sortNameFor, warmCatalogLengths, isLandscapeCatalog, showLandscape, productionYear, originalLanguage, studioDescriptorsOf, wantedYears, extraFiltersOf, type Window } from './items';
import { dashedGuid, encodeJellyfinId, normaliseJellyfinId, parseStremioId, stremioIdFor } from './ids';
import { canPlay, coalesce, fetchStreams, FULL_SUPPORT, playSupportOf, type PlaySupport, fileFor, languageCode, languageName, mediaSourceFor, normaliseStreamBase, forgetDuration, placeholderMediaSource, recallDuration, recallFailure, recallIssued, recallStreams, rememberDuration, rememberIssued, rememberFailure, rememberStreams, runtimeTicksFrom, streamClient, streamsState, streamUserAgent, toNotice, toPlayable, visualTagsOf, type StreamClient } from './streams';
import { fetchAddonSubtitles, formatOf, pickStreamFirst, type PreferredLanguages, recallOffered, rememberOffered, subtitleBody, subtitleCodecFor, subtitleExtensionOf, subtitleFormatFor, subtitleLanguage, type SubtitleTrack } from './subtitles';
import { subtitleLanguageName, subtitleMenuTitles } from './subtitles';
import { heldNextUp, memoNextUp, resumeSnapshot, resumeUserData } from './resume';
import { withRowArt } from './rowArt';
import { animeSequels } from './sequels';
import { listSeasonFingerprints, saveSeasonFingerprint } from './fingerprints';
import { isAnimeTitle, showIdentity } from './canonicalIds';
import { keepsAnimeOnly, sourceFor } from './trackerSource';
import { refreshSeriesIndex, seriesIndex, warmSeriesIndex, libraryDescendantsOn } from './episodeIndex';
import { authorizeQuickConnect, claimQuickConnect, initiateQuickConnect, quickConnectResult, readQuickConnect } from './quickConnect';
import { playbackAllowed, viewingTimeZone } from './viewingHours';
import { isPicturePath, sendPicture } from './pictures';
import { avatarTag, everyoneUserId, keepsUnderProfileCap, listProfiles, profileById, profileByName, profileByUserId, profileKey, profileTags, scopeConfigToProfile, type Profile } from './profiles';
import { itemSegments, segmentId, type SegmentType } from './segments';
import { hasCreditDate, personByName, personCredits, resolvePerson, similarTitles } from './people';
import { titleCards } from '../titleCards';
import { allBoxSets, boxSetGenres, boxSetMembers, boxSetsDeep, boxSetsFor, boxSetsUnder, collectionById, collectionView, folderById, type MembersPage } from './collections';
import { applyWatchlistState, entryItemType, orderWatchlist, setWatchlisted, watchlistEntries, watchlistItems } from './watchlist';
import { asksForFavourites, asksForResumable, carriesProviderId, chainPicks, excludedKey, excludedTitles, facetsOf, imdbKindsOf, listTotal, oneTitlePerNumber, providerIdsAsked, studioFilterOf, titleIdsFor, withoutTitles, yearItems } from './libraryFilters';
import { studioListing, yearListing } from './discoverPages';
import { DESCENDANTS_PAGE_MAX, LibraryUnavailable, descendantKindsAsked, holdsShows, libraryDescendants } from './libraryDescendants';
import { filmKeys, oneDatePerFilm, popularReleases, popularReleasesKey } from './popularReleases';
import { hasTmdbKey } from '../getTmdb';
import { applyRatings, applyWatchedState, finishedSeries, ownNextUpRows, seriesCountsAmong, upcomingFollowed, watchedAmong, watchedHistory, watchedSnapshot, type NextUpRow, type UpcomingRow } from './watched';
import { cachedArtwork, heldArtwork, type Artwork } from './artwork';
import { oneIdAsked, withCriticRatings } from './criticRatings';
import { ImageQueueFull, SIZED_WIDTH, imageQueueFull, inImageSlot, shrinkToWidth, widthStep } from '../posterCache/resize';
import { IMAGE_CSP } from '../posterCache/proxyResponse';
import { registerStubs } from './stubs';
import { registerThemeSongs } from './themeSongs';
import { checkIndex } from './themeIndex';
import { createAddonReader, hash as addonHash } from './addonReader';
import { liveTvEnabled, liveTvFor, liveTvReady, liveTvRecall, type GateDeps } from './livetv/gate';
import { registerLiveTv } from './livetv/routes';
import { noteFilmVersion, registerIntros } from './intros';
import { liveAllowed, liveFavourite, liveGroups, liveItem, livePlayback, liveSearch, liveTvViewFor, type HandlerDeps } from './livetv/handlers';
import { livePrimaryKind, liveTvViewId } from './livetv/items';
import { liveReportGuard } from './livetv/reports';
import { asDefault, createLivePins, liveSourceIds, pickLive, pinScope, sourcesNamed } from './livetv/sources';
import { GONE, placementFor } from './livetv/lineup';
import { addonFetch, addonFetchMaxBytes, readCappedResponse } from '../../utils/outboundGuard';
import { answerPlaylistListing, hasPlaylists, playlistAsItem, playlistConcurrency, playlistImages, playlistsFolder, registerPlaylistRoutes, type PlaylistRouteDeps } from './playlists';
import { noteWantsPeople } from './viewer';
import { absoluteNumberOf, episodeFileIndex } from './packFiles';
import { decodeCursor, exportRow, findUser, historyPage, historyUsers, isEpisodeVideo, itemIdForVideo, userByKey, videoIdsOf } from './history';
import { clientPlayedAt, liveSessionsFor, recordPlayed, recordPlayedUpTo, recordLiveWatching, recordPlaying, recordProgress, recordStopped, recordUnplayed, recordUserData, saveUserConfiguration, sessionTouchDue, touchSessions, trackPreferencesFor, type LiveSession } from './playstate';
import { defaultAudioIndex, defaultSubtitleIndex, usesOriginalLanguage, type TrackPreferences } from './trackDefaults';
import { CULTURES } from './languageTags';
import { EVERYONE, readUserConfiguration } from './userConfiguration';
import { givenConfiguration, inTurn, noteGiven } from './givenConfiguration';

const database: any = require('../database');

const logger = consola.withTag('Jellyfin');
const TOKEN_PARAM = /([?&](?:api_?key|token|x-emby-token|x-mediabrowser-token|playsessionid)=)[^&#]*/gi;

const NUMERIC_ORDER = new Intl.Collator(undefined, { numeric: true });
const NEXT_UP_LOOKAHEAD = 3;
// A film out longer than this with no release dates on hand is taken as out at home too.
const HOME_RELEASE_LOOKBACK_MS = 365 * 24 * 60 * 60 * 1000;

function maxMediaSources(): number {
  return envInt('JELLYFIN_MAX_MEDIA_SOURCES', 50, 1);
}

function streamNoticesOffered(): boolean {
  return String(require('../settingsService').getSetting('JELLYFIN_STREAM_NOTICES') ?? 'true').trim().toLowerCase() !== 'false';
}

function encodeSeriesId(descriptor: any): string {
  return encodeJellyfinId({ k: 'series', t: descriptor.t, i: descriptor.i });
}

/** A show's episodes from the meta in hand, for seasons counted before the show is indexed. */
function seriesVideosOf(meta: any): Map<string, any[]> {
  return new Map(meta?.id && Array.isArray(meta.videos) ? [[String(meta.id), meta.videos]] : []);
}

/**
 * The episode a tracker row names, among a meta's episodes: by the row's own
 * id, by its aliases, by the meta's own id with the row's numbering, and last
 * by season and episode number alone.
 */
async function locateEpisode(episodes: any[], videoId: string, mediaType: string, metaId: string, config: any = {}): Promise<any | undefined> {
  const byId = (id: string) => {
    const parsed = parseStremioId(id);
    if (!parsed) return undefined;
    const wanted = encodeJellyfinId({ k: 'episode', t: mediaType, i: parsed.base, s: parsed.season, e: parsed.episode as number });
    return episodes.find((episode: any) => episode.Id === wanted);
  };
  const parsed = parseStremioId(videoId);
  if (!parsed) return undefined;
  let found = byId(videoId);
  if (found) return found;
  const { videoIdAliases } = require('./aliases');
  for (const alias of await videoIdAliases(videoId, config)) {
    found = byId(alias);
    if (found) return found;
  }
  if (parsed.base !== metaId) {
    found = byId(parsed.season === null || parsed.season === undefined ? `${metaId}:${parsed.episode}` : `${metaId}:${parsed.season}:${parsed.episode}`);
    if (found) return found;
  }
  // An absolute number only matches an absolute list.
  const absolute = parsed.season === null || parsed.season === undefined;
  return episodes.find(
    (episode: any) =>
      episode.IndexNumber === parsed.episode &&
      (absolute ? episode.ParentIndexNumber === null || episode.ParentIndexNumber === undefined : episode.ParentIndexNumber === parsed.season)
  );
}

async function videoForEpisode(meta: any, descriptor: any, config: any = {}): Promise<any | null> {
  const direct = findEpisodeVideo(meta, descriptor);
  if (direct) return direct;
  const { stremioIdFor } = require('./idsCodec');
  const { videoIdAliases } = require('./aliases');
  const videoId = stremioIdFor(descriptor);
  if (!videoId) return null;
  const wanted = new Set<string>([videoId, ...(await videoIdAliases(videoId, config))]);
  return (Array.isArray(meta?.videos) ? meta.videos : []).find((video: any) => wanted.has(String(video?.id))) ?? null;
}

async function episodeForDescriptor(episodes: any[], descriptor: any, wanted: string, metaId: string, config: any = {}): Promise<any | undefined> {
  const exact = episodes.find((episode: any) => episode.Id === wanted);
  if (exact) return exact;
  const { stremioIdFor } = require('./idsCodec');
  const videoId = stremioIdFor(descriptor);
  if (videoId) {
    const linked = await locateEpisode(episodes, videoId, descriptor.t, metaId, config);
    if (linked) return linked;
  }
  return episodes.find((episode: any) => episode.IndexNumber === descriptor.e && episode.ParentIndexNumber === descriptor.s);
}

// The episode a video id names, built alone when it names one exactly; anything
// looser builds the series and locates as locateEpisode always has.
async function locateOneEpisode(meta: any, mediaType: string, seriesId: string, serverId: string, videoId: string, config: any = {}): Promise<any | undefined> {
  const parsed = parseStremioId(videoId);
  if (parsed) {
    const descriptor: any = { k: 'episode', t: mediaType, i: parsed.base, s: parsed.season, e: parsed.episode as number };
    const video = findEpisodeVideo(meta, descriptor);
    if (video) {
      const episode = buildEpisode(meta, video, mediaType, seriesId, serverId);
      if (episode.Id === encodeJellyfinId(descriptor)) return episode;
    }
  }
  return locateEpisode(buildEpisodes(meta, mediaType, seriesId, serverId, null), videoId, mediaType, String(meta.id), config);
}

// Builds only the episode an id names; anything short of an exact match builds
// the whole series and matches as episodeForDescriptor always has.
async function episodeItemFor(meta: any, descriptor: any, seriesId: string, serverId: string, wanted: string, config: any = {}): Promise<any | undefined> {
  const video = findEpisodeVideo(meta, descriptor);
  if (video) {
    const episode = buildEpisode(meta, video, descriptor.t, seriesId, serverId);
    if (episode.Id === wanted) return episode;
  }
  const episodes = buildEpisodes(meta, descriptor.t, seriesId, serverId, null);
  return episodeForDescriptor(episodes, descriptor, wanted, String(meta.id), config);
}

// An anime episode's id names its own entry; the library may group the show under an IMDb id.
async function seriesForEpisode(userUUID: string, config: any, descriptor: any): Promise<{ meta: any; seriesId: string } | null> {
  const idMapper: any = require('../id-mapper');
  const perEntry = /^(kitsu|mal|anilist|anidb):/.test(String(descriptor.i));
  const { perEntryAnime } = require('./watchlistSources');
  const grouped = perEntry && !perEntryAnime(config);
  if (grouped) {
    const numeric = parseInt(String(descriptor.i).split(':')[1], 10);
    const mapping = String(descriptor.i).startsWith('kitsu:') ? idMapper.getMappingByKitsuId(numeric)
      : String(descriptor.i).startsWith('mal:') ? idMapper.getMappingByMalId(numeric)
      : String(descriptor.i).startsWith('anilist:') ? idMapper.getMappingByAnilistId(numeric)
      : idMapper.getMappingByAnidbId(numeric);
    const imdb = mapping?.imdb_id;
    if (imdb) {
      const meta = await fetchMeta(userUUID, 'series', String(imdb));
      if (meta && (await videoForEpisode(meta, descriptor, config))) {
        return { meta, seriesId: encodeJellyfinId({ k: 'series', t: descriptor.t, i: String(meta.id) }) };
      }
    }
  }
  const meta = await fetchMeta(userUUID, 'series', descriptor.i);
  return meta ? { meta, seriesId: encodeSeriesId(descriptor) } : null;
}

/** A channel as the asking client sees it, for live TV; null where it is not offered. */
type ChannelLookup = (descriptor: any) => Promise<any | null>;

async function nowPlayingItem(userUUID: string, config: any, serverId: string, itemId: string, channel?: ChannelLookup): Promise<any | null> {
  const descriptor = await decodeJellyfinId(itemId);
  if (descriptor?.k === 'channel') return channel ? channel(descriptor) : null;
  if (descriptor?.k === 'movie') {
    const meta = await fetchMeta(userUUID, 'movie', descriptor.i);
    if (!meta) return null;
    const item = metaToBaseItem(meta, descriptor.t, serverId, null);
    item.Id = normaliseJellyfinId(itemId);
    return item;
  }
  if (descriptor?.k !== 'episode') return null;
  const found = await seriesForEpisode(userUUID, config, descriptor);
  if (!found) return null;
  const wanted = normaliseJellyfinId(itemId);
  return (await episodeItemFor(found.meta, descriptor, found.seriesId, serverId, wanted, config)) ?? null;
}

type ActivityCounts = { byKey: Map<string, any>; favourites: Map<string, number> };

const activityMemo = new LRUCache<string, Promise<ActivityCounts>>({ max: envInt('JELLYFIN_RESUME_CACHE_MAX', 500, 1) });

/**
 * The Activity page's counts, held for a while: the apps ask every few seconds
 * while it is open, and counting folds every row a history holds.
 */
function activityCounts(userUUID: string, config: any): Promise<ActivityCounts> {
  const held = activityMemo.get(userUUID);
  if (held) return held;
  const work = (async (): Promise<ActivityCounts> => {
    const byKey: Map<string, any> = await require('./dashboard').playCounts(userUUID);
    const owners = historyUsers(config, userUUID, null).filter((user) => user.owns);
    const favourites = new Map<string, number>();
    for (const user of owners) {
      const scoped = scopeConfigToProfile({ ...config }, userUUID, user.profile.id);
      scoped.userUUID = userUUID;
      favourites.set(user.key, (await watchlistEntries(userUUID, scoped).catch(() => ({ entries: [] }))).entries.length);
    }
    return { byKey, favourites };
  })();
  activityMemo.set(userUUID, work, { ttl: envInt('JELLYFIN_ACTIVITY_COUNTS_TTL', 300, 10) * 1000 });
  work.catch(() => activityMemo.delete(userUUID));
  return work;
}

/** What each device is playing, from its last progress report, as a Jellyfin session carries it. */
async function withNowPlaying(userUUID: string, config: any, serverId: string, sessions: any[], channel?: ChannelLookup): Promise<void> {
  const profile = profileKey(config);
  const window = envInt('JELLYFIN_DASHBOARD_LIVE_SECONDS', 120, 10) * 1000;
  const now = Date.now();
  const playing = new Map<string, LiveSession>();
  for (const live of await liveSessionsFor(userUUID)) {
    if (live.profile !== profile || !live.device || now - live.at > window) continue;
    if (!playing.has(live.device)) playing.set(live.device, live);
  }
  await Promise.all(sessions.map(async (session) => {
    const live = playing.get(String(session.DeviceId));
    if (!live) return;
    const item = await nowPlayingItem(userUUID, config, serverId, live.itemId, channel).catch(() => null);
    if (!item) return;
    session.NowPlayingItem = item;
    session.PlayState = playStateOf(live);
  }));
}

function playStateOf(live: LiveSession): any {
  return {
    PositionTicks: live.positionMs * 10000,
    CanSeek: true,
    IsPaused: live.paused,
    IsMuted: false,
    PlayMethod: 'DirectStream',
    RepeatMode: 'RepeatNone',
    PlaybackOrder: 'Default',
  };
}

/** What every user of the account is playing now, one session per device. */
async function playingSessions(userUUID: string, config: any, serverId: string, channel?: ChannelLookup): Promise<any[]> {
  const window = envInt('JELLYFIN_DASHBOARD_LIVE_SECONDS', 120, 10) * 1000;
  const now = Date.now();
  const seen = new Set<string>();
  const live = (await liveSessionsFor(userUUID)).filter((s) => {
    if (!s.device || now - s.at > window || seen.has(`${s.profile}|${s.device}`)) return false;
    seen.add(`${s.profile}|${s.device}`);
    return true;
  });
  const sessions = await Promise.all(live.map(async (s) => {
    const viewer = profileById(config, userUUID, s.viewer ?? (s.profile || null));
    if (!viewer) return null;
    const scoped = scopeConfigToProfile({ ...config }, userUUID, viewer.id);
    scoped.userUUID = userUUID;
    const item = await nowPlayingItem(userUUID, scoped, serverId, s.itemId, channel).catch(() => null);
    if (!item) return null;
    const client = { client: s.app?.client ?? 'Unknown', device: s.app?.device ?? 'Unknown', deviceId: s.device!, version: s.app?.version ?? '0.0.0' };
    return { ...sessionInfo(viewer.userId, serverId, viewer.name, client), NowPlayingItem: item, PlayState: playStateOf(s) };
  }));
  return sessions.filter(Boolean);
}

/** An episode its meta does not list yet, built from the tracker's air date. */
function episodeFromDate(meta: any, row: { videoId: string | null; episode: number; mediaType: string }, released: string, seriesId: string, serverId: string): any {
  const host = process.env.HOST_NAME?.startsWith('http') ? process.env.HOST_NAME : `https://${process.env.HOST_NAME}`;
  const thumbnail = meta.background || (Date.parse(released) <= Date.now() ? `${host}/missing_thumbnail.png` : null);
  const video = { ...(row.videoId ? { id: row.videoId } : {}), episode: row.episode, released, ...(thumbnail ? { thumbnail } : {}) };
  return buildEpisode(meta, video, row.mediaType, seriesId, serverId);
}

function localAddress(req: any): string {
  const host = process.env.HOST_NAME || req.get('host') || '';
  return host.startsWith('http') ? host : `https://${host}`;
}

function baseFor(req: any): string {
  return `${localAddress(req)}/jellyfin/${req.params.userUUID}`;
}

function avatarAddress(req: any, { avatar }: Profile): string | null {
  return isPicturePath(avatar) ? `${localAddress(req)}${avatar}` : avatar;
}

/** Metas a shelf hydrates at once; each cold anime meta is several Jikan calls. */
function shelfConcurrency(): number {
  return envInt('JELLYFIN_SHELF_META_CONCURRENCY', 4, 1);
}

/** The profile a signed-in request belongs to, or the unrestricted user. */
function sessionProfile(req: any, config: any): Profile {
  const profile = profileById(config, req.params.userUUID, req.jellyfin?.profileId ?? null);
  if (!profile) throw Object.assign(new Error('This user no longer exists'), { statusCode: 401 });
  return profile;
}

/** The profile whose settings a request is for. The main user may name anyone; for the others any id but everyone's means their own. */
function settingsProfile(req: any, config: any, userId: unknown): string {
  if (normaliseJellyfinId(String(userId ?? '')) === everyoneUserId(req.params.userUUID)) return EVERYONE;
  const caller = sessionProfile(req, config);
  return ((caller.id === null && profileByUserId(config, req.params.userUUID, userId)) || caller).id ?? '';
}

function refusedEveryones(req: any, res: any, profile: string): boolean {
  if (profile !== EVERYONE || !req.jellyfin?.profileId) return false;
  res.status(403).json({ Message: "Only the main user can change everyone's settings" });
  return true;
}

/** A request's played filter, in either spelling a client sends it. */
function playedFilter(req: any): 'played' | 'unplayed' | null {
  const filters = String(req.query.Filters ?? req.query.filters ?? '').split(',').map((f) => f.trim().toLowerCase());
  const flag = String(req.query.IsPlayed ?? req.query.isPlayed ?? '').toLowerCase();
  if (filters.includes('isplayed') || flag === 'true') return 'played';
  if (filters.includes('isunplayed') || flag === 'false') return 'unplayed';
  return null;
}

async function playedPick(req: any, userUUID: string, config: any, type: string, serverId: string, parentId: string): Promise<{ pick?: (metas: any[]) => Promise<any[]>; key: string }> {
  const played = playedFilter(req);
  if (!played) return { key: '' };
  const snapshot = await watchedSnapshot(userUUID, config);
  return {
    key: `|${played}`,
    pick: async (metas: any[]) => {
      const built = metas.map((meta: any) => metaToBaseItem(meta, type, serverId, parentId));
      await applyWatchedState(built, snapshot, userUUID, profileKey(config));
      return metas.filter((_: any, i: number) => (built[i].UserData?.Played === true) === (played === 'played'));
    },
  };
}

function favouritePick(req: any, userUUID: string, config: any, type: string, serverId: string, parentId: string): { pick?: (metas: any[]) => Promise<any[]>; key: string } {
  if (!asksForFavourites(req.query, clientHasOwnWatchlist())) return { key: '' };
  // Read once for the request, not once for every page the walk judges.
  let entries: Promise<any[]> | undefined;
  return {
    key: '|favourite',
    pick: async (metas: any[]) => {
      entries ??= watchlistEntries(userUUID, config, Number.MAX_SAFE_INTEGER, true).then((read) => read.entries);
      const built = metas.map((meta: any) => metaToBaseItem(meta, type, serverId, parentId));
      const descriptors = new Map<string, any>();
      await Promise.all(built.map(async (item: any) => {
        const descriptor = await decodeJellyfinId(String(item.Id));
        if (descriptor) descriptors.set(String(item.Id), descriptor);
      }));
      await applyWatchlistState(built, userUUID, config, descriptors, await entries);
      return metas.filter((_: any, i: number) => built[i].UserData?.IsFavorite === true);
    },
  };
}

async function resumablePick(req: any, userUUID: string, config: any, type: string, serverId: string, parentId: string): Promise<{ pick?: (metas: any[]) => Promise<any[]>; key: string }> {
  if (!asksForResumable(req.query)) return { key: '' };
  const snapshot = await watchedSnapshot(userUUID, config);
  return {
    key: '|resumable',
    pick: async (metas: any[]) => {
      const built = metas.map((meta: any) => metaToBaseItem(meta, type, serverId, parentId));
      await applyWatchedState(built, snapshot, userUUID, profileKey(config), config);
      return metas.filter((_: any, i: number) => Number(built[i].UserData?.PlaybackPositionTicks) > 0);
    },
  };
}

const LIVE_MANIFEST_TTL_SECONDS = 7 * 24 * 60 * 60;

const liveTvGate: GateDeps = {
  enabled: liveTvEnabled,
  capped: hasAgeRatingCap,
  baseFor: (config: any) => normaliseStreamBase(config?.jellyfinStreamUrl || ''),
  addon: createAddonReader({
    userAgent: () => streamUserAgent(),
    fetch: addonFetch,
    readBody: (response) => readCappedResponse(response, addonFetchMaxBytes()),
    store: redis
      ? { get: (key) => redis!.get(key), set: (key, value) => redis!.set(key, value, 'EX', LIVE_MANIFEST_TTL_SECONDS) }
      : undefined,
  }),
};

const livePins = createLivePins();

async function userFor(
  profile: Profile,
  serverId: string,
  configuration?: any,
  owner?: { config: any; userUUID: string },
  { liveTv = true }: { liveTv?: boolean } = {}
): Promise<any> {
  const user = userDto(profile.userId, serverId, profile.name, avatarTag(profile));
  if (configuration) user.Configuration = configuration;
  if (owner) user.aiostreams = { profile: profile.id ?? '', owner: profile.id === null, everyone: dashedGuid(everyoneUserId(owner.userUUID)) };
  if (profile.downloads === false) user.Policy = { ...user.Policy, EnableContentDownloading: false };
  const scoped = owner?.config ? scopeConfigToProfile({ ...owner.config }, owner.userUUID, profile.id ?? null) : null;
  // SyncPlay refuses a user held to an age rating, so the app is told not to offer it.
  if (scoped && hasAgeRatingCap(scoped)) {
    user.Policy = { ...user.Policy, SyncPlayAccess: 'None' };
  }
  if (liveTv && scoped) {
    await liveTvRecall(liveTvGate, scoped);
    user.Policy = { ...user.Policy, EnableLiveTvAccess: liveTvFor(liveTvGate, scoped) !== null };
  }
  return user;
}

const CACHEABLE_PATH =
  /^\/(items\/[^/]+\/images\/|persons\/[^/]+\/images|userimage|users\/[^/]+\/images|images\/general|videos\/)/i;

function landingPage(req: any): string {
  const origin = `${req.protocol}://${req.get('host')}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AIOMetadata for Jellyfin</title>
<style>
  body { font: 16px/1.6 system-ui, sans-serif; margin: 0; padding: 3rem 1.5rem;
         background: #101418; color: #e6e9ee; }
  main { max-width: 34rem; margin: 0 auto; }
  h1 { font-size: 1.3rem; margin: 0 0 1rem; }
  p { margin: 0 0 1rem; color: #aab3c0; }
  code { background: #1c2430; padding: .15rem .4rem; border-radius: .25rem; color: #e6e9ee; }
  a { color: #7aa7ff; }
</style>
</head>
<body>
<main>
  <h1>AIOMetadata for Jellyfin</h1>
  <p>This address is a Jellyfin-compatible API, not a web client. Add
     <code>${origin}${req.baseUrl}</code> as a server in a Jellyfin app and sign
     in with your configuration password.</p>
  <p>Streams are played directly, so nothing is transcoded here.</p>
  <p><a href="${origin}/configure">Open the configuration page</a></p>
</main>
</body>
</html>`;
}

const streamCacheKey = (userUUID: string, profile: string, type: string, id: string, client?: StreamClient): string =>
  `${userUUID}:${profile}:${type}:${id}:${client?.tag ?? ''}`;

export type NextUpSource = 'server' | 'tracker' | 'sequel';

export interface NextUpStep {
  outcome: 'shown' | 'caught-up' | 'airs-later' | 'no-air-date' | 'missing-episode' | 'no-meta' | 'finished' | 'dropped' | 'on-hold' | 'not-anime' | 'rating-cap' | 'duplicate';
  next?: { season: number | null; number: number | null; name: string | null };
  from?: { season: number | null; number: number | null; name: string | null };
  airsAt?: number;
  episodes?: number;
  watched?: number;
  total?: number;
  left?: number;
  leftMs?: number | null;
  newAt?: number | null;
  meta?: any;
}

type NextUpTrace = (row: any, source: NextUpSource, step: NextUpStep) => void;

let nextUpTracer: ((userUUID: string, config: any, trace: NextUpTrace) => Promise<any[]>) | null = null;
let calendarReader: ((userUUID: string, config: any, from: number, to: number, withFilms?: boolean) => Promise<any[]>) | null = null;
let titleReader: ((userUUID: string, config: any, itemId: string) => Promise<{ meta: any; item: any; episodes: any[]; seasons: any[] } | null>) | null = null;
let searchReader: {
  catalogs: (userUUID: string, config: any) => Promise<Array<{ id: string; type: string; name: string }>>;
  run: (userUUID: string, config: any, catalog: { id: string; type: string }, term: string) => Promise<any[]>;
} | null = null;

export async function searchCatalogs(userUUID: string, config: any): Promise<Array<{ id: string; type: string; name: string }>> {
  return searchReader ? searchReader.catalogs(userUUID, config) : [];
}

export async function runSearchCatalog(userUUID: string, config: any, catalog: { id: string; type: string }, term: string): Promise<any[]> {
  return searchReader ? searchReader.run(userUUID, config, catalog, term) : [];
}

let personReader: {
  detail: (userUUID: string, config: any, personId: string) => Promise<{ item: any; credits: any[] } | null>;
  titles: (userUUID: string, config: any, personId: string, types: string | undefined, roles: string[], start: number, take: number, ascending: boolean) => Promise<{ items: any[]; total: number; next: number }>;
} | null = null;

export async function readPerson(userUUID: string, config: any, personId: string): Promise<{ item: any; credits: any[] } | null> {
  return personReader ? personReader.detail(userUUID, config, personId) : null;
}

export async function readPersonTitles(userUUID: string, config: any, personId: string, types: string | undefined, roles: string[], start: number, take: number, ascending: boolean): Promise<{ items: any[]; total: number; next: number }> {
  return personReader ? personReader.titles(userUUID, config, personId, types, roles, start, take, ascending) : { items: [], total: 0, next: start };
}

export async function readTitle(userUUID: string, config: any, itemId: string): Promise<{ meta: any; item: any; episodes: any[]; seasons: any[] } | null> {
  return titleReader ? titleReader(userUUID, config, itemId) : null;
}

let itemsReader: ((req: any, ids: string[]) => Promise<any[]>) | null = null;

/** Items by id as a client's listing has them, for a request made on its behalf. */
export async function readItems(req: any, ids: string[]): Promise<any[]> {
  return itemsReader ? itemsReader(req, ids) : [];
}

export async function readCalendar(userUUID: string, config: any, from: number, to: number, withFilms = false): Promise<any[] | null> {
  return calendarReader ? calendarReader(userUUID, config, from, to, withFilms) : null;
}

const episodeLabel = (episode: any) => ({
  season: Number.isFinite(episode?.ParentIndexNumber) ? episode.ParentIndexNumber : null,
  number: Number.isFinite(episode?.IndexNumber) ? episode.IndexNumber : null,
  name: episode?.Name ?? null,
});

export async function explainNextUp(userUUID: string, config: any, trace: NextUpTrace): Promise<boolean> {
  if (!nextUpTracer) return false;
  await nextUpTracer(userUUID, config, trace);
  return true;
}

interface TrackChoice {
  preferences: TrackPreferences;
  original: string | null;
}

export function createJellyfinRouter(options: { loginRateLimit?: any } = {}): any {
  const loginRateLimit = options.loginRateLimit || ((_req: any, _res: any, next: any) => next());
  const router = express.Router({ mergeParams: true, caseSensitive: false });

  const syncPlay: SyncPlayDeps = {
    loadConfig,
    profileFor: sessionProfile,
    profileKey,
    clientInfo,
    nowPlaying: async (req, config) => {
      const deviceId = clientInfo(req).deviceId;
      const profile = profileKey(config);
      const window = envInt('JELLYFIN_DASHBOARD_LIVE_SECONDS', 120, 10) * 1000;
      const now = Date.now();
      const live = (await liveSessionsFor(req.params.userUUID)).find((s) => s.profile === profile && s.device === deviceId && now - s.at <= window);
      return live ? { itemId: live.itemId, positionTicks: live.positionMs * 10000, paused: live.paused, at: live.at } : null;
    },
    decode: decodeJellyfinId,
    restricted: hasAgeRatingCap,
    store: createRedisStore(redis),
    push: pushToDevice,
    liveDevices,
  };
  onDeviceGone((userUUID, profile, deviceId) => deviceGone(syncPlay, userUUID, profile, deviceId));
  onDeviceBack((userUUID, profile, deviceId) => deviceBack(syncPlay, userUUID, profile, deviceId));

  router.use(express.json({ limit: '1mb', type: ['application/json', 'text/json', 'application/*+json'] }));
  router.use(express.urlencoded({ extended: false }));

  router.use((req: any, res: any, next: any) => {
    res.setHeader('Access-Control-Allow-Origin', req.get('origin') || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  router.use((req: any, _res: any, next: any) => {
    if (/^\/(emby|mediabrowser)(\/|$)/i.test(req.url)) {
      req.url = req.url.replace(/^\/(emby|mediabrowser)/i, '') || '/';
    }
    if (req.url.length > 1 && /\/(\?|$)/.test(req.url)) {
      req.url = req.url.replace(/\/(\?|$)/, '$1');
    }
    next();
  });

  // A client that parses every response as JSON reads a bodyless 304 as the server being unreachable.
  router.use((req: any, res: any, next: any) => {
    if (!CACHEABLE_PATH.test(req.path)) {
      delete req.headers['if-none-match'];
      delete req.headers['if-modified-since'];
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  router.use((req: any, res: any, next: any) => {
    const query = req.originalUrl.includes('?') ? `?${req.originalUrl.split('?')[1]}`.replace(TOKEN_PARAM, '$1***') : '';
    const line = `${req.method} ${req.path}${query}`;
    const started = process.hrtime.bigint();
    res.once('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const slow = envInt('JELLYFIN_SLOW_REQUEST_MS', 1000, 1);
      if (ms >= slow) logger.warn(`${Math.round(ms)}ms ${res.statusCode} ${line}`);
      else logger.debug(`${Math.round(ms)}ms ${res.statusCode} ${line}`);
    });
    next();
  });

  // The official SDK parses ids as UUIDs and refuses the bare form. ServerId is
  // a plain string, but a client matches it to the Id it saw at discovery.
  // A media source's Id stays bare, as a real server sends it: a client reads it up to the first dash.
  const ID_FIELD = /^(Id|ItemId|ParentId|SeriesId|SeasonId|UserId|ServerId|AlbumId|ChannelId|ParentLogoItemId|ParentBackdropItemId|ParentThumbItemId|ParentPrimaryImageItemId|Key|DisplayPreferencesId|PlaylistItemId)$/;
  const BARE_GUID = /^[0-9a-f]{32}$/i;
  // Apple TV has no browser to open a web link, so its trailers open in the YouTube app.
  const APPLE_TV = /tvos|apple ?tv/i;
  const youtubeApp = (trailer: any): any =>
    typeof trailer?.Url === 'string' ? { ...trailer, Url: trailer.Url.replace(/^https?:\/\/(www\.)?youtube\.com\//i, 'youtube://www.youtube.com/') } : trailer;
  const jsonReplacer = (appleTv: boolean) => {
    const sources = new WeakSet<object>();
    return function (this: any, key: string, value: any): any {
      if (typeof value === 'string') {
        return BARE_GUID.test(value) && (ID_FIELD.test(key) || key.endsWith('Ids')) && !(key === 'Id' && sources.has(this)) ? dashedGuid(value) : value;
      }
      if (!value || typeof value !== 'object') return value;
      if (key === 'MediaSources') {
        for (const source of Array.isArray(value) ? value : [value]) if (source && typeof source === 'object') sources.add(source);
        return value;
      }
      if (!Array.isArray(value)) return value;
      if (key.endsWith('Ids')) return value.map((x) => (typeof x === 'string' && BARE_GUID.test(x) ? dashedGuid(x) : x));
      if (appleTv && key === 'RemoteTrailers') return value.map(youtubeApp);
      return value;
    };
  };

  const seenClients = new LRUCache<string, true>({ max: 2000 });
  router.use((req: any, res: any, next: any) => {
    const info = clientInfo(req);
    const label = `${info.client} | ${info.device}`;
    if (!seenClients.has(label) && info.client !== 'Unknown') {
      seenClients.set(label, true);
      logger.info(`Client seen: ${label} (${info.version})`);
    }
    const started = Date.now();
    res.on('finish', () => {
      const from = info.client !== 'Unknown' ? `${label} (${info.version})` : `ua ${req.get('user-agent') || 'none'}`;
      const fields = [req.query?.Fields, req.query?.fields].flat().filter((value) => value != null).join(',');
      logger.debug(`${req.method} ${String(req.originalUrl || '').split('?')[0]} ${res.statusCode} ${Date.now() - started}ms from ${from}${fields ? ` Fields=${fields}` : ''}`);
    });
    const appleTv = APPLE_TV.test(info.client) || APPLE_TV.test(info.device);
    const send = (body: any) => {
      if (res.headersSent) return res;
      if (!res.get('Content-Type')) res.set('Content-Type', 'application/json');
      return sendJson(req, res, body, jsonReplacer(appleTv));
    };
    res.json = (body: any) => {
      const rating = res.statusCode < 300 ? withCriticRatings(body, oneIdAsked(req.query)) : null;
      if (!rating) return send(body);
      rating.then(() => send(body), () => send(body));
      return res;
    };
    next();
  });

  router.use(attachJellyfinContext);
  router.use((req: any, _res: any, next: any) => runWithClient(req, next));

  // --- Handshake ---

  router.get('/System/Info/Public', (req: any, res: any) => {
    res.json({ ...publicSystemInfo(serverIdFor(req.params.userUUID), baseFor(req)), aiostreams: extensionInfo(localAddress(req)) });
  });

  registerSyncPlayPublic(router);

  router.all('/System/Ping', (_req: any, res: any) => {
    res.json(SERVER_NAME);
  });

  router.get('/QuickConnect/Enabled', (_req: any, res: any) => {
    res.json(true);
  });

  router.post('/QuickConnect/Initiate', loginRateLimit, async (req: any, res: any) => {
    const request = await initiateQuickConnect(req.params.userUUID, clientInfo(req));
    res.json(quickConnectResult(request));
  });

  router.get('/QuickConnect/Connect', async (req: any, res: any) => {
    const request = await readQuickConnect(req.params.userUUID, String(req.query.secret ?? req.query.Secret ?? ''));
    if (!request) {
      res.status(404).json({ Message: 'Unknown quick connect secret' });
      return;
    }
    res.json(quickConnectResult(request));
  });

  // A client styles itself with whatever the server hands out here.
  const customCss = (): string => String(require('../settingsService').getSetting('JELLYFIN_CUSTOM_CSS') || '');

  router.get('/Branding/Configuration', (_req: any, res: any) => {
    res.json({ LoginDisclaimer: '', CustomCss: customCss(), SplashscreenEnabled: false });
  });

  router.get('/Branding/Splashscreen', (_req: any, res: any) => {
    res.status(404).end();
  });

  // The web client asks for this while the sign-in page is still loading, so it
  // has to answer before there is a token to answer with.
  router.get(['/Branding/Css', '/Branding/Css.css'], (_req: any, res: any) => {
    res.type('text/css').send(customCss());
  });

  router.get('/Users/Public', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID).catch(() => null);
    if (!config) {
      res.json([]);
      return;
    }
    const serverId = serverIdFor(userUUID);
    res.json(await Promise.all(listProfiles(config, userUUID).map((p) => userFor(p, serverId, undefined, { config, userUUID }, { liveTv: false }))));
  });

  // Anonymous, like item art: a client renders it with a plain image tag.
  const avatarFor = async (req: any, res: any, userId: string): Promise<void> => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID).catch(() => null);
    const profile = config && userId && profileByUserId(config, userUUID, userId);
    if (!profile || !profile.avatar) {
      res.status(404).end();
      return;
    }
    if (isPicturePath(profile.avatar)) {
      await sendPicture(res, profile.avatar, 'no-cache');
      return;
    }
    res.redirect(302, profile.avatar);
  };
  router.get(['/Users/:userId/Images/Primary', '/Users/:userId/Images/Primary/:index'], (req: any, res: any) =>
    avatarFor(req, res, String(req.params.userId)));
  // Jellyfin 10.9 moved user images here.
  router.get('/UserImage', (req: any, res: any) => avatarFor(req, res, String(req.query.userId ?? req.query.UserId ?? '')));

  // --- Authentication ---

  /** Compared in constant time so a wrong guess reveals nothing by how long it took. */
  const signIn = async (req: any, res: any, userUUID: string, config: any, profile: Profile, own = false): Promise<void> => {
    const serverId = serverIdFor(userUUID);
    const token = await mintToken(userUUID, profile.id, own);
    // Known before the client can open a socket with only this token.
    rememberTokenDevice(userUUID, token, clientInfo(req));

    res.json({
      User: await userFor(profile, serverId, await giveConfiguration(token, userUUID, profile.id ?? ''), { config, userUUID }),
      SessionInfo: sessionInfo(profile.userId, serverId, profile.name, clientInfo(req)),
      AccessToken: token,
      ServerId: serverId,
    });
  };

  const matchesAppPassword = (stored: string, supplied: string): boolean => {
    const a = Buffer.from(String(stored));
    const b = Buffer.from(supplied);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  /** The configuration this password opens, or null. */
  const configForPassword = async (userUUID: string, password: string): Promise<any> => {
    const config = await database.verifyUserAndGetConfig(userUUID, password);
    if (config) return config;
    // An account that signs in through a provider has no configuration password
    // to type, and a client's sign-in form cannot run that flow, so a password
    // issued for these clients is accepted here as well.
    const stored = await database.getUserConfig(userUUID).catch(() => null);
    return stored?.jellyfinAppPassword && matchesAppPassword(stored.jellyfinAppPassword, password) ? stored : null;
  };

  /** The person whose name and own password these are. Any other name is nobody, never the main user. */
  const personByOwnPassword = async (req: any, userUUID: string, password: string): Promise<{ config: any; profile: Profile } | null> => {
    const name = String(req.body?.Username ?? req.body?.username ?? '').trim().toLowerCase();
    const config = name && password ? await database.getUserConfig(userUUID).catch(() => null) : null;
    if (!config) return null;
    for (const profile of listProfiles(config, userUUID)) {
      if (profile.id && profile.name.toLowerCase() === name && (await ownPasswordOpens(userUUID, profile, password, clientAddress(req)))) return { config, profile };
    }
    return null;
  };

  router.post('/Users/AuthenticateByName', loginRateLimit, async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const password = String(req.body?.Pw ?? req.body?.pw ?? req.body?.Password ?? '');

    let config: any = null;
    let pin = '';
    for (const candidate of splitSecret(password)) {
      config = await configForPassword(userUUID, candidate.password);
      if (config) {
        pin = candidate.pin;
        break;
      }
    }
    if (!config) {
      const person = await personByOwnPassword(req, userUUID, password);
      if (person) {
        await signIn(req, res, userUUID, person.config, person.profile, true);
        return;
      }
      logger.debug(`Rejected Jellyfin login for ${userUUID}`);
      res.status(401).json({ Message: 'Invalid username or password' });
      return;
    }

    const profile = profileByName(config, userUUID, req.body?.Username ?? req.body?.username);
    if (!(await pinOpens(userUUID, profile, pin))) {
      res.status(401).json({ Message: 'PIN required' });
      return;
    }
    await signIn(req, res, userUUID, config, profile);
  });

  router.post('/Users/AuthenticateWithQuickConnect', loginRateLimit, async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const request = await claimQuickConnect(userUUID, String(req.body?.Secret ?? req.body?.secret ?? ''));
    if (!request) {
      res.status(401).json({ Message: 'Quick connect request is not approved' });
      return;
    }

    const config = await database.getUserConfig(userUUID).catch(() => null);
    if (!config) {
      res.status(401).json({ Message: 'Unknown configuration' });
      return;
    }

    const profile = profileById(config, userUUID, request.profileId);
    if (!profile) {
      res.status(401).json({ Message: 'Quick connect request is not approved' });
      return;
    }

    await signIn(req, res, userUUID, config, profile, request.own === true);
  });

  router.post('/Sessions/Logout', async (req: any, res: any) => {
    if (req.jellyfin?.authenticated) {
      await leaveOnLogout(req, syncPlay).catch((error: any) => logger.debug(`SyncPlay leave on sign-out failed: ${error?.message || error}`));
    }
    await revokeToken(req.jellyfin?.token);
    res.status(204).end();
  });

  // A client derives the API base by truncating the address at /web, so /web must answer.
  router.all('/', (req: any, res: any) => {
    res.redirect(302, `${req.baseUrl}/web/`);
  });
  router.all(['/web', '/web/index.html'], (req: any, res: any) => {
    res.type('html').send(landingPage(req));
  });

  router.get(PLAYBACK_PATHS, admitPlaySession);

  // Every miss falls to the sign-in check, so it is the same 401 whatever was wrong.
  router.get(SUBTITLE_PATHS, async (req: any, res: any, next: any) => {
    if (req.jellyfin.token || playSessionAsked(req.query)) return next();
    const { itemId } = await unwrapMarker(String(req.params.itemId));
    const sent = recallOffered(subtitleKey(req.params.userUUID, itemId, String(req.params.mediaSourceId)));
    const track = sent?.tracks[parseInt(String(req.params.index), 10) - sent.start];
    const converted = track && (await subtitleBody(track.url, formatOf(String(req.params.format))));
    if (!converted) return next();
    sendSubtitle(res, converted);
  });

  // --- Authenticated surface ---

  router.use(requireAuth);
  // Artwork passes requireAuth without a token check, so only a request that signed in is remembered.
  router.use((req: any, _res: any, next: any) => {
    if (req.jellyfin?.authenticated) rememberTokenDevice(req.jellyfin.userUUID, extractToken(req), clientInfo(req));
    next();
  });

  router.get('/System/Info', (req: any, res: any) => {
    res.json({ ...systemInfo(serverIdFor(req.params.userUUID), baseFor(req)), aiostreams: extensionInfo(localAddress(req)) });
  });

  // A session opened with the configuration's password has proved it, so only a PIN tells
  // its users apart. A user with a PIN asks for it on every switch, back to itself too, or
  // handing over a signed-in device would hand it over. A session opened with one user's own
  // password has proved nothing about the others, so they ask for a password as well.
  type Secret = 'pin' | 'password' | 'password-pin';
  const heldTo = (req: any, target: Profile): boolean => req.jellyfin?.own === true && target.id !== (req.jellyfin?.profileId ?? null);
  const switchNeeds = (req: any, target: Profile): Secret | null => {
    if (heldTo(req, target)) return target.pin ? 'password-pin' : 'password';
    return target.pin ? 'pin' : null;
  };

  /** Whether what was typed opens `target` from this session, and whether by that user's own password. */
  const switchOpens = async (req: any, userUUID: string, target: Profile, typed: string): Promise<{ own: boolean } | null> => {
    if (!heldTo(req, target)) return !target.pin || (await pinOpens(userUUID, target, typed)) ? { own: req.jellyfin?.own === true } : null;
    for (const candidate of typed ? splitSecret(typed) : []) {
      if (await configForPassword(userUUID, candidate.password)) return (await pinOpens(userUUID, target, candidate.pin)) ? { own: false } : null;
    }
    return (await ownPasswordOpens(userUUID, target, typed, clientAddress(req))) ? { own: true } : null;
  };

  router.get('/AIOStreams/Users', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID).catch(() => null);
    if (!config) {
      res.json([]);
      return;
    }
    const serverId = serverIdFor(userUUID);
    res.json(await Promise.all(listProfiles(config, userUUID).map(async (profile) => ({
      user: await userFor(profile, serverId, undefined, { config, userUUID }),
      avatar: avatarAddress(req, profile),
      hidden: false,
      needs: switchNeeds(req, profile),
    }))));
  });

  router.post('/AIOStreams/Token', loginRateLimit, async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID).catch(() => null);
    const profile = config && profileByUserId(config, userUUID, req.body?.UserId);
    if (!profile) {
      res.status(404).json({ Message: 'User not found' });
      return;
    }
    const opened = await switchOpens(req, userUUID, profile, String(req.body?.Pw ?? ''));
    if (!opened) {
      res.status(401).json({ Message: 'Invalid password' });
      return;
    }
    await signIn(req, res, userUUID, config, profile, opened.own);
  });

  router.get('/AIOStreams/Activity', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID).catch(() => null);
    if (!config) {
      res.json({ users: [], sessions: [] });
      return;
    }
    const serverId = serverIdFor(userUUID);
    const caller = req.jellyfin?.profileId ?? null;
    const users = historyUsers(config, userUUID, caller);
    const [{ byKey, favourites }, sessions] = await Promise.all([
      activityCounts(userUUID, config),
      caller ? Promise.resolve([]) : playingSessions(userUUID, config, serverId, channelFor(req)),
    ]);
    const main = listProfiles(config, userUUID)[0];
    res.json({
      users: await Promise.all(users.map(async (user) => {
        const row: any = byKey.get(user.key);
        return {
          user: await userFor(user.profile, serverId, undefined, { config, userUUID }),
          avatar: avatarAddress(req, user.profile),
          hidden: false,
          locked: Boolean(user.profile.pin),
          historyOf: dashedGuid(user.key ? user.profile.userId : main.userId),
          counts: user.owns
            ? { played: row?.played ?? 0, movies: row?.movies ?? 0, episodes: row?.episodes ?? 0, inProgress: row?.inProgress ?? 0, favorites: favourites.get(user.key) ?? 0, lastAt: row?.lastAt ?? null }
            : null,
        };
      })),
      sessions,
    });
  });

  router.get('/AIOStreams/History', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    const stored = await database.getUserConfig(userUUID).catch(() => null);
    if (!config || !stored) {
      res.json({ items: [], cursor: null });
      return;
    }
    const users = historyUsers(stored, userUUID, req.jellyfin?.profileId ?? null);
    const asked = req.query.userId ?? req.query.UserId;
    const scoped = asked ? findUser(users, asked) : undefined;
    if (asked && !scoped) {
      res.status(404).json({ Message: 'User not found' });
      return;
    }
    const owners = userByKey(users);
    const keys = scoped ? [scoped.key] : [...owners.keys()];
    const limit = Math.min(Math.max(1, parseInt(String(req.query.limit ?? req.query.Limit ?? 50), 10) || 50), 200);
    const localOnly = String(req.query.source ?? '') === 'local';
    const serverId = serverIdFor(userUUID);
    const page = (from: string | undefined) => historyPage(
      (take, after) => database.listHistoryRows(userUUID, keys, { limit: take, after, localOnly }),
      (candidates) => mapWithConcurrency(candidates, envInt('JELLYFIN_DASHBOARD_DESCRIBE_CONCURRENCY', 8, 1), (entry) =>
        nowPlayingItem(userUUID, config, serverId, itemIdForVideo(entry.videoId)).catch(() => null)
      ),
      limit,
      decodeCursor(from),
      (videoIds, pagedThrough) => database.listHistoryRows(userUUID, keys, { limit: videoIds.length * keys.length, localOnly, videoIds, pagedThrough }),
      config
    );
    let { entries, cursor } = await page(req.query.cursor);
    // An app can take an empty page for the end.
    for (let skipped = 0; !entries.length && cursor && skipped < 20; skipped += 1) ({ entries, cursor } = await page(cursor));
    res.json({
      items: entries.map((entry) => {
        const episode = isEpisodeVideo(entry.videoId);
        const { profile, videoId, item, ...rest } = entry;
        return {
          userId: dashedGuid((owners.get(profile) ?? users[0]).profile.userId),
          kind: episode ? 'episode' : 'movie',
          favorite: false,
          ...rest,
          item: item ?? { Id: itemIdForVideo(videoId), Name: videoId, Type: episode ? 'Episode' : 'Movie' },
        };
      }),
      cursor,
    });
  });

  // Local only: a tracker that still lists a title brings it back on its next sync.
  router.post('/AIOStreams/History/Clear', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const stored = await database.getUserConfig(userUUID).catch(() => null);
    const users = stored ? historyUsers(stored, userUUID, req.jellyfin?.profileId ?? null) : [];
    const user = findUser(users, req.body?.userId ?? req.body?.UserId);
    if (!user) {
      res.status(404).json({ Message: 'User not found' });
      return;
    }
    const keys = req.body?.itemKeys;
    if (keys !== undefined && (!Array.isArray(keys) || !keys.length || keys.length > 1000 || keys.some((key: any) => typeof key !== 'string' || !key))) {
      res.status(400).json({ Message: 'userId and optional itemKeys expected' });
      return;
    }
    activityMemo.delete(userUUID);
    const cleared = await database.clearHistory(userUUID, user.key, keys ? [...new Set(keys.flatMap((key: string) => videoIdsOf(key)))] : undefined);
    const { invalidateResume } = require('./resume');
    invalidateResume(userUUID);
    logger.info(`Cleared ${cleared} history row(s) of ${userUUID}${user.key ? ` (${user.key})` : ''}${keys ? '' : ', all of it'}`);
    res.json({ cleared });
  });

  // Written a page at a time, so a long history is never held whole.
  router.get('/AIOStreams/History/Export', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const stored = await database.getUserConfig(userUUID).catch(() => null);
    const owners = stored ? historyUsers(stored, userUUID, req.jellyfin?.profileId ?? null).filter((user) => user.owns) : [];
    const keys = owners.map((user) => user.key);
    res.setHeader('Content-Disposition', `attachment; filename="watch-history-${userUUID.slice(0, 8)}.json"`);
    res.type('json');
    let gone = false;
    res.once('close', () => (gone = true));
    const write = (chunk: string): Promise<void> => {
      if (res.write(chunk)) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => {
          res.off('drain', done);
          res.off('close', done);
          resolve();
        };
        res.once('drain', done);
        res.once('close', done);
      });
    };
    try {
      const head = JSON.stringify({
        exportedAt: new Date().toISOString(),
        users: owners.map((user) => ({ id: dashedGuid(user.profile.userId), profile: user.key, name: user.profile.name })),
      });
      await write(`${head.slice(0, -1)},"rows":[`);
      const size = 1000;
      let after: { profile: string; videoId: string } | undefined;
      let first = true;
      while (!gone) {
        const page: any[] = await database.listPlaystatePage(userUUID, keys, size, after);
        if (!page.length) break;
        await write(`${first ? '' : ','}${page.map((row) => JSON.stringify(exportRow(row))).join(',')}`);
        first = false;
        if (page.length < size) break;
        const last = page[page.length - 1];
        after = { profile: String(last.profile ?? ''), videoId: String(last.video_id) };
      }
      res.end(']}');
    } catch (error: any) {
      logger.warn(`History export failed for ${userUUID}: ${error?.message || error}`);
      res.destroy();
    }
  });

  router.post('/QuickConnect/Authorize', async (req: any, res: any) => {
    const config = await loadConfig(req);
    const asked = req.query.userId ?? req.query.UserId;
    const profile = (asked && profileByUserId(config, req.params.userUUID, asked)) || sessionProfile(req, config);
    if (profile.id !== (req.jellyfin?.profileId ?? null) && switchNeeds(req, profile)) {
      res.status(403).json({ Message: 'Switch to this user to approve a device for them' });
      return;
    }
    const request = await authorizeQuickConnect(req.params.userUUID, String(req.query.code ?? req.query.Code ?? ''), profile.id, req.jellyfin?.own === true);
    if (!request) {
      res.status(404).json({ Message: 'Unknown quick connect code' });
      return;
    }
    res.json(true);
  });

  router.get('/System/Endpoint', (_req: any, res: any) => {
    res.json({ IsLocal: false, IsInNetwork: false });
  });

  router.get('/System/Configuration', (_req: any, res: any) => {
    res.json({ EnableMetrics: false, ServerName: SERVER_NAME });
  });

  const giveConfiguration = (token: string, userUUID: string, profile: string, onFailure: () => any = userConfiguration): Promise<any> =>
    inTurn(userUUID, profile, async () => {
      const configuration = await readUserConfiguration(userUUID, profile).then((read) => read.configuration, (error: any) => {
        logger.warn(`User configuration read failed: ${error?.message || error}`);
        return onFailure();
      });
      if (configuration) await noteGiven(token, profile, configuration);
      return configuration;
    });

  const meHandler = async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const serverId = serverIdFor(userUUID);
    const config = await database.getUserConfig(userUUID);
    const profile = (req.params.userId && profileByUserId(config, userUUID, req.params.userId)) || sessionProfile(req, config);
    const configuration = heldTo(req, profile) ? undefined : await giveConfiguration(req.jellyfin.token, userUUID, profile.id ?? '');
    res.json(await userFor(profile, serverId, configuration, { config, userUUID }));
  };
  router.get('/Users/Me', meHandler);

  router.get('/Users/:userId/Configuration', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const profile = settingsProfile(req, await database.getUserConfig(userUUID), req.params.userId);
    const configuration = await giveConfiguration(req.jellyfin.token, userUUID, profile, () => null);
    if (!configuration) {
      res.status(503).json({ Message: 'Service Unavailable' });
      return;
    }
    res.json(configuration);
  });

  router.post(['/Users/:userId/Configuration', '/Users/Configuration'], async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID);
    const profile = settingsProfile(req, config, req.params.userId);
    if (refusedEveryones(req, res, profile)) return;
    if (req.body && typeof req.body === 'object') {
      const token = req.jellyfin.token;
      await inTurn(userUUID, profile, async () => {
        const given = await givenConfiguration(token, profile);
        await noteGiven(token, profile, await saveUserConfiguration(userUUID, profile, req.body, given));
      }).catch((error: any) => logger.debug(`User configuration save failed: ${error?.message || error}`));
    }
    res.status(204).end();
  });
  router.get('/Users', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await database.getUserConfig(userUUID);
    const serverId = serverIdFor(userUUID);
    res.json(await Promise.all(listProfiles(config, userUUID).map((p) => userFor(p, serverId, undefined, { config, userUUID }))));
  });
  router.get('/Users/:userId', meHandler);

  /** The libraries and, as in Jellyfin once the user has a playlist, their folder. */
  const userViews = async (req: any, userUUID: string, serverId: string, config: any): Promise<any[]> => {
    const [views, playlists] = await Promise.all([buildViews(userUUID, serverId, config), hasPlaylists(req, config)]);
    return playlists ? [...views, playlistsFolder(serverId, null)] : views;
  };

  const viewsHandler = (withLiveTv: boolean) => async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    if (!config) {
      res.json(itemList([], 0, 0));
      return;
    }
    const [libraries] = await Promise.all([
      userViews(req, userUUID, serverIdFor(userUUID), config),
      withLiveTv ? liveTvRecall(liveTvGate, config) : undefined,
    ]);
    const liveView = withLiveTv ? liveTvViewFor(req, liveTv, config) : null;
    const views = liveView ? [...libraries, liveView] : libraries;
    res.json(itemList(views, views.length, 0));
  };
  router.get(['/Users/:userId/Views', '/UserViews'], viewsHandler(true));
  router.get('/Library/MediaFolders', viewsHandler(false));

  // Part of at least one client's startup, so a 404 here is fatal.
  router.get('/Library/VirtualFolders', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    if (!config) {
      res.json([]);
      return;
    }
    const views = await buildViews(userUUID, serverIdFor(userUUID), config);
    res.json(
      views.map((view: any) => ({
        Name: view.Name,
        Locations: [view.Path],
        CollectionType: view.CollectionType ?? null,
        LibraryOptions: {
          Enabled: true,
          EnableRealtimeMonitor: false,
          PathInfos: [],
        },
        ItemId: view.Id,
        PrimaryImageItemId: view.Id,
        RefreshStatus: 'Idle',
      }))
    );
  });

  // Both spellings: newer clients ask the /UserViews form, and a 404 is fatal.
  router.get(['/UserViews/GroupingOptions', '/Users/:userId/GroupingOptions'], async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    if (!config) {
      res.json([]);
      return;
    }
    const views = await buildViews(userUUID, serverIdFor(userUUID), config);
    res.json(views.map((v: any) => ({ Name: v.Name, Id: v.Id })));
  });

  const qInt = (req: any, name: string, fallback: number): number => {
    const raw = req.query[name] ?? req.query[name.charAt(0).toLowerCase() + name.slice(1)];
    const parsed = parseInt(String(raw), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  router.get(['/Items', '/Users/:userId/Items'], async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 100)), 500);
    const includeItemTypes = req.query.IncludeItemTypes ?? req.query.includeItemTypes;
    const officialRatings = req.query.OfficialRatings ?? req.query.officialRatings;
    const years = req.query.Years ?? req.query.years;
    const studios = await studioFilterOf(req.query, decodeJellyfinId);
    const extra = extraFiltersOf(req.query);
    const walkedExtra = { ...extra, tags: null };
    const excludedTitleIds = await excludedTitles(req.query, decodeJellyfinId);
    const recursive = String(req.query.Recursive ?? req.query.recursive ?? '').toLowerCase() === 'true';
    const rootParent = isRootParent(req.query.ParentId ?? req.query.parentId, userUUID);
    const parentId = rootParent ? undefined : req.query.ParentId ?? req.query.parentId;
    if (parentId && normaliseJellyfinId(String(parentId)) === liveTvViewId(liveTv)) {
      res.json(itemList([], 0, startIndex));
      return;
    }
    const filters = String(req.query.Filters ?? req.query.filters ?? '');

    const config = await loadConfig(req);
    if (!config) {
      res.json(itemList([], 0, startIndex));
      return;
    }

    const serverId = serverIdFor(userUUID);

    // A title by its IMDb, TMDB or TVDB id is built from that id, as sync tools look a title up, rather than found in a catalog.
    const providerIds = providerIdsAsked(req.query);
    if (providerIds) {
      const wanted = new Set(String(includeItemTypes ?? '').split(',').map((t) => t.trim()).filter(Boolean));
      const { cacheWrapGlobal } = require('../getCache');
      const { find } = require('../getTmdb');
      const kindsOf = (imdbId: string) => cacheWrapGlobal(`jf-imdb-kinds:${imdbId}`, () => imdbKindsOf(imdbId, (id) => find({ id, external_source: 'imdb_id' }, config)), 86400)
        .catch(() => [] as Array<'movie' | 'series'>);
      const imdbKinds = new Map(await Promise.all(providerIds.filter(({ provider }) => provider === 'imdb').map(async ({ id }) => [id, await kindsOf(id)] as const)));
      const ids = titleIdsFor(providerIds, includeItemTypes, new Map([...imdbKinds].filter(([, kinds]) => kinds.length))).map(({ kind, id }) => encodeJellyfinId({ k: kind, t: kind, i: id }));
      const built = ids.length ? await itemsForIds(req, ids, false, shelfConcurrency()) : [];
      const seen = new Set<string>();
      // Tried as a film and as a show, a number is kept only where it is that title's own.
      const bothKinds = wanted.has('Movie') === wanted.has('Series');
      const asked = new Set(filters.split(',').map((f) => f.trim()));
      const carried = built
        .filter((item: any) => (!wanted.size || wanted.has(item.Type)) && (!bothKinds || carriesProviderId(item, providerIds)) && !seen.has(item.Id) && seen.add(item.Id));
      const items = (bothKinds ? oneTitlePerNumber(carried, providerIds) : carried)
        .filter((item: any) => (!asked.has('IsPlayed') || item.UserData?.Played === true)
          && (!asked.has('IsUnplayed') || item.UserData?.Played !== true)
          && (!asked.has('IsResumable') || Number(item.UserData?.PlaybackPositionTicks) > 0))
        .filter(keepsUnderProfileCap(config));
      res.json(itemList(items.slice(startIndex, startIndex + limit), items.length, startIndex));
      return;
    }

    // The playlist listing reads ParentId itself, so under the root it is handed a query without one.
    const playlistReq = rootParent
      ? Object.create(req, { query: { value: Object.fromEntries(Object.entries(req.query).filter(([key]) => key.toLowerCase() !== 'parentid')), enumerable: true } })
      : req;
    if (await answerPlaylistListing(playlistReq, res, playlistDeps, config)) return;

    // The watchlist, newest first, is every client's favourites; older clients ask for it by likes.
    // Inside a catalog library it is that catalog's titles on the watchlist, filtered further down.
    const inCatalogLibrary = parentId ? (await decodeJellyfinId(String(parentId)))?.k === 'view' : false;
    if (asksForFavourites(req.query, clientHasOwnWatchlist()) && !inCatalogLibrary) {
      const started = Date.now();
      const wanted = includeItemTypes
        ? new Set(String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean))
        : null;
      if (wanted && !wanted.has('Movie') && !wanted.has('Series')) {
        res.json(itemList([], 0, startIndex));
        return;
      }
      const { watchlistOrigins } = require('./dashboard');
      const origins = { WatchlistSources: watchlistOrigins(config) };
      const sortBy = req.query.SortBy ?? req.query.sortBy;
      const sortOrder = req.query.SortOrder ?? req.query.sortOrder;
      const shelved = await serverWatchlistItems(userUUID, config, serverId, wanted);
      if (shelved) {
        const page = sortItems(shelved, sortBy, sortOrder).slice(startIndex, startIndex + limit);
        await applyWatchedState(page, await watchedSnapshot(userUUID, config), userUUID, profileKey(config));
        res.json({ ...itemList(page, shelved.length, startIndex), ...origins, WatchlistComplete: true });
        return;
      }
      const read = await watchlistEntries(userUUID, config);
      const entries = read.entries.filter((entry) =>
        !wanted || wanted.has(entryItemType(entry))
      );
      const listed = Date.now() - started;
      const ordered = await orderWatchlist(userUUID, entries, sortBy, sortOrder, shelfConcurrency());
      const items = await watchlistItems(userUUID, config, serverId, ordered.slice(startIndex, startIndex + limit), shelfConcurrency());
      await applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config));
      const count = read.exhausted ? entries.length : Math.max(entries.length, startIndex + items.length + limit);
      logger.debug(`Favourites for ${userUUID} from ${clientInfo(req).client}/${clientInfo(req).version}: ${items.length} of ${count}, types ${includeItemTypes ?? 'any'}, from ${startIndex}, in ${Date.now() - started}ms (entries ${listed}ms)`);
      res.json({ ...itemList(items, count, startIndex), ...origins, WatchlistComplete: read.complete !== false });
      return;
    }

    // Dropped shows are the disliked ones, as a dislike drops a show. Rated is not a
    // Jellyfin filter: it lists the titles this profile rated, newest first.
    const filterList = filters.split(',').map((f) => f.trim());
    const library = filterList.includes('Dislikes') ? 'dropped' : filterList.includes('Rated') ? 'ratings' : null;
    if (library) {
      const wanted = includeItemTypes ? String(includeItemTypes).split(',').map((t) => t.trim()) : null;
      const fits = (type: 'movie' | 'series') => !wanted || wanted.includes(type === 'movie' ? 'Movie' : 'Series');
      const { libraryPicks } = require('./dashboard');
      const picks = (await libraryPicks(userUUID, config, library)).filter((pick: any) => pick.types.some(fits));
      const page = picks.slice(startIndex, startIndex + limit);
      const built = await mapWithConcurrency(page, shelfConcurrency(), async (pick: any) => {
        for (const type of pick.types.filter(fits)) {
          const meta = await fetchMeta(userUUID, type, pick.metaId).catch(() => null);
          if (!meta) continue;
          const item = metaToBaseItem(meta, type, serverId, null);
          if (pick.at) item.DateCreated = new Date(pick.at).toISOString();
          else delete item.DateCreated;
          if (library === 'dropped') item.UserData = { ...item.UserData, Likes: false };
          return item;
        }
        return null;
      });
      const items = built.filter(Boolean).filter(keepsUnderProfileCap(config));
      await applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
      res.json(itemList(items, picks.length, startIndex));
      return;
    }
    const minPremiere = Date.parse(String(req.query.MinPremiereDate ?? req.query.minPremiereDate ?? ''));
    const maxPremiere = Date.parse(String(req.query.MaxPremiereDate ?? req.query.maxPremiereDate ?? ''));
    const wantsEpisodes = String(includeItemTypes ?? '').split(',').map((t) => t.trim()).includes('Episode');
    if (!parentId && wantsEpisodes && (Number.isFinite(minPremiere) || Number.isFinite(maxPremiere))) {
      const dayMs = 24 * 60 * 60 * 1000;
      const today = Math.floor(Date.now() / dayMs) * dayMs;
      const earliest = today - envInt('JELLYFIN_CALENDAR_PAST_DAYS', 75, 0) * dayMs;
      const latest = today + (envInt('JELLYFIN_CALENDAR_FUTURE_DAYS', 365, 1) + 1) * dayMs;
      const from = Math.max(earliest, Number.isFinite(minPremiere) ? minPremiere : earliest);
      const to = Math.min(latest, Number.isFinite(maxPremiere) ? maxPremiere : latest);
      if (from > to) {
        res.json(itemList([], 0, startIndex));
        return;
      }
      const withFilms = String(includeItemTypes ?? '').split(',').map((t) => t.trim()).includes('Movie');
      const episodes = await heldCalendar(userUUID, config, from, to, withFilms);
      const pageSize = (req.query.Limit ?? req.query.limit) === undefined ? 500 : limit;
      res.json(itemList(episodes.slice(startIndex, startIndex + pageSize), episodes.length, startIndex));
      return;
    }

    const playedFlag = String(req.query.IsPlayed ?? req.query.isPlayed ?? '').toLowerCase() === 'true';
    if ((filters.split(',').map((f) => f.trim()).includes('IsPlayed') || playedFlag) && !parentId) {
      const started = Date.now();
      const wanted = includeItemTypes
        ? new Set(String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean))
        : new Set(['Movie', 'Episode']);
      const countOnly = String(req.query.Limit ?? req.query.limit ?? '') === '0';
      const snapshot = await watchedSnapshot(userUUID, config);
      const profile = profileKey(config);

      type Played =
        | { kind: 'movie' | 'episode'; id: string; metaId?: string; mediaType: 'movie' | 'series' | 'anime'; at: number }
        | { kind: 'series'; id: string; mediaType: 'series' | 'anime'; at: number };
      const played: Played[] = [];

      if (wanted.has('Movie') || wanted.has('Episode')) {
        const kinds = new Set<string>([wanted.has('Movie') ? 'movie' : '', wanted.has('Episode') ? 'episode' : '']);
        played.push(...(await watchedHistory(snapshot, [...kinds].filter(Boolean) as Array<'movie' | 'episode'>, envInt('JELLYFIN_HISTORY_TRACKER_LIMIT', 20000, 1))));
        const database: any = require('../database');
        const { groupBySpelling } = require('./aliases');
        const rows: any[] = await database.listPlaystatePlayedFor(userUUID, envInt('JELLYFIN_HISTORY_LOCAL_LIMIT', 5000, 1), profile).catch(() => []);
        const onTracker = await watchedAmong(snapshot, rows.map((row) => String(row.video_id)));
        const finishedAt = new Map<string, number>();
        for (const watch of await database.listWatchesFor(userUUID, profile, rows.map((row) => String(row.video_id))).catch(() => [])) {
          finishedAt.set(watch.video_id, Math.max(finishedAt.get(watch.video_id) ?? 0, watch.watched_at));
        }
        for (const group of (await groupBySpelling(rows, config ?? {})) as any[][]) {
          if (group.some((row: any) => onTracker.has(String(row.video_id)))) continue;
          const row = group.find((r: any) => String(r.video_id).startsWith('tt')) ?? group[0];
          const videoId = String(row.video_id);
          const parsed = parseStremioId(videoId);
          if (!parsed) continue;
          const isEpisode = parsed.episode !== null;
          if (!kinds.has(isEpisode ? 'episode' : 'movie')) continue;
          const finished = Math.max(0, ...group.map((r: any) => finishedAt.get(String(r.video_id)) ?? 0));
          const at = finished || Math.max(...group.map((r: any) => Number(r.last_played_at) || 0));
          played.push(
            isEpisode
              ? { kind: 'episode', id: videoId, metaId: parsed.base, mediaType: videoId.startsWith('kitsu:') ? 'anime' : 'series', at }
              : { kind: 'movie', id: videoId, mediaType: 'movie', at }
          );
        }
      }

      if (wanted.has('Series')) {
        for (const show of await finishedSeries(snapshot)) {
          played.push({ kind: 'series', id: show.id, mediaType: show.id.startsWith('kitsu:') ? 'anime' : 'series', at: show.at });
        }
      }

      if (countOnly) {
        res.json(itemList([], played.length, startIndex));
        return;
      }
      played.sort((a, b) => b.at - a.at || NUMERIC_ORDER.compare(b.id, a.id));

      const page = played.slice(startIndex, startIndex + limit);
      const shows = [...new Set(page.flatMap((entry) => (entry.kind === 'episode' && entry.metaId ? [entry.metaId] : [])))];
      await warmSeriesIndex(userUUID, shows);
      const built = await mapWithConcurrency(page, shelfConcurrency(), async (entry): Promise<any | null> => {
        if (entry.kind === 'movie') {
          const meta = await fetchMeta(userUUID, 'movie', entry.id);
          return meta ? metaToBaseItem(meta, 'movie', serverId, null) : null;
        }
        if (entry.kind === 'series') {
          const meta = await fetchMeta(userUUID, 'series', entry.id);
          return meta ? metaToBaseItem(meta, entry.mediaType, serverId, null) : null;
        }
        if (!entry.metaId) return null;
        const meta = await seriesIndex(userUUID, entry.metaId);
        if (!meta) return null;
        const mediaType = entry.mediaType === 'anime' ? 'anime' : 'series';
        return (await locateOneEpisode(meta, mediaType, encodeJellyfinId({ k: 'series', t: mediaType, i: String(meta.id) }), serverId, entry.id, config ?? {})) ?? null;
      });
      const items = built.filter(Boolean);
      await applyWatchedState(items, snapshot, userUUID, profile, config ?? undefined);
      const seen = new Set<string>();
      const shelf = items
        .filter((item: any) => item.UserData?.Played === true && !seen.has(item.Id) && seen.add(item.Id))
        .filter(keepsUnderProfileCap(config));
      logger.debug(`History for ${userUUID} from ${clientInfo(req).client}: ${shelf.length} of ${played.length}, types ${[...wanted].join(',')}, from ${startIndex}, in ${Date.now() - started}ms`);
      res.json(itemList(shelf, played.length, startIndex));
      return;
    }

    const searchTerm = req.query.SearchTerm ?? req.query.searchTerm;

    // Particular items by id, not a listing of whichever library comes first.
    const idsRaw = req.query.Ids ?? req.query.ids;
    if (idsRaw) {
      const ids = String(idsRaw).split(',').map((id) => id.trim()).filter(Boolean);
      const items = await itemsForIds(req, ids, ids.length === 1, shelfConcurrency());
      res.json(itemList(items, items.length, 0));
      return;
    }

    // Clients send Genres pipe-delimited, or GenreIds holding our own guids.
    // A catalog's genre extra takes exactly one value, so only the first is
    // passed on rather than silently dropping the filter altogether.
    const genreNames: string[] = [];
    const rawGenres = req.query.Genres ?? req.query.genres ?? req.query.Genre ?? req.query.genre;
    if (typeof rawGenres === 'string' && rawGenres) {
      genreNames.push(...rawGenres.split('|').filter(Boolean));
    }

    const rawGenreIds = req.query.GenreIds ?? req.query.genreIds;
    if (!genreNames.length && typeof rawGenreIds === 'string' && rawGenreIds) {
      for (const id of rawGenreIds.split('|').filter(Boolean)) {
        const decoded = await decodeJellyfinId(id);
        if (decoded && decoded.k === 'genre') genreNames.push(decoded.g);
      }
    }

    // A client builds one row per kind by ruling out the kinds another row owns.
    // Where that leaves nothing this server publishes, the row wants to be empty
    // rather than filled with the same titles under a heading they do not belong
    // to. Only movies and episodes are video; a series is a folder.
    const queryList = (...values: any[]): Set<string> =>
      new Set(
        values
          .flat()
          .filter(Boolean)
          .flatMap((value: any) => String(value).split(','))
          .map((value: string) => value.trim())
          .filter(Boolean)
      );

    const excluded = queryList(req.query.ExcludeItemTypes ?? req.query.excludeItemTypes);
    const wantedMedia = queryList(req.query.MediaTypes ?? req.query.mediaTypes);

    if (excluded.size || wantedMedia.size) {
      const survives = (['Movie', 'Series', 'Episode'] as const).some((kind) => {
        if (excluded.has(kind)) return false;
        if (!wantedMedia.size) return true;
        return wantedMedia.has(kind === 'Series' ? 'Unknown' : 'Video');
      });

      if (!survives) {
        res.json(itemList([], 0, startIndex));
        return;
      }
    }

    const extras: Record<string, string> = {};
    if (genreNames.length) extras.genre = genreNames[0];

    if (genreNames.length > 1) {
      logger.debug(`Only the first of ${genreNames.length} genres is filterable: ${genreNames[0]}`);
    }

    const personIds = String(req.query.PersonIds ?? req.query.personIds ?? '').split(',').map((v) => v.trim()).filter(Boolean);
    if (personIds.length) {
      const asked = req.query.Limit ?? req.query.limit;
      const take = asked === undefined ? envInt('JELLYFIN_FILMOGRAPHY_PAGE', 100, 1) : limit;
      const ascending = String(req.query.SortOrder ?? req.query.sortOrder ?? '').toLowerCase().startsWith('asc');
      const personTypes = String(req.query.PersonTypes ?? req.query.personTypes ?? '').split(',').map((v) => v.trim()).filter(Boolean);
      const { items, total } = await personItems(userUUID, config, serverId, personIds[0], includeItemTypes, personTypes, startIndex, take, ascending);
      res.json(itemList(items, total, startIndex));
      return;
    }

    // Clients build search rows here, one call per section: /Search/Hints is
    // a single flat list with no way to express them.
    if (searchTerm) {
      const askedKinds = includeItemTypes ? String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean) : [];
      const live = await liveSearch(req, liveTv, { term: String(searchTerm), includeItemTypes: askedKinds, startIndex, limit });
      if (live && !live.rest.length) {
        res.json(itemList(live.items, live.total, startIndex));
        return;
      }
      const kinds = live ? live.rest : askedKinds;
      const titleKinds = kinds.filter((kind) => kind !== 'Person');
      const [people, titles] = await Promise.all([
        kinds.includes('Person') ? peopleMatching(config, serverId, String(searchTerm)) : [],
        kinds.length && !titleKinds.length ? [] : searchAcross(
          userUUID,
          config,
          serverId,
          String(searchTerm),
          startIndex + limit,
          kinds.length ? titleKinds.join(',') : includeItemTypes
        ),
      ]);
      const found = [...people, ...titles, ...(live?.items ?? [])];
      const page = found.slice(startIndex, startIndex + limit);
      await applyWatchedState(page.filter((item: any) => item.Type !== 'Person' && item.Type !== 'TvChannel' && item.Type !== 'Program'), await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config, {
        indexWaitMs: envInt('JELLYFIN_SEARCH_INDEX_WAIT_MS', 3000, 0),
      });
      res.json(itemList(page, people.length + titles.length + (live?.total ?? 0), startIndex));
      return;
    }

    if (!parentId) {
      // Resumable titles across every library are the resume shelf.
      if (asksForResumable(req.query)) {
        await resumeHandler(req, res);
        return;
      }

      // A year asked across every library is TMDB's whole year, as a person is their whole filmography. A provider
      // applies only the year or studio, so a request naming anything else as well is left to the walk, which applies
      // it all. A provider that fails is reported rather than walked around, as the walk reads every catalog; without
      // a TMDB key the walk is all there is.
      const yearSet = wantedYears(years);
      const onlyLink = !extras.genre && !officialRatings && !wantedTags(req.query.Tags ?? req.query.tags)
        && extra.minRating === null && !extra.statuses && !extra.folders && !excludedTitleIds;
      const linkLimit = limit > envInt('JELLYFIN_LIST_PAGE_MAX', 50, 20) * 2 ? envInt('JELLYFIN_LIST_PAGE_MAX', 50, 20) : limit;
      const linkOptions = {
        config,
        userUUID,
        serverId,
        includeItemTypes,
        sortBy: req.query.SortBy ?? req.query.sortBy,
        sortOrder: req.query.SortOrder ?? req.query.sortOrder,
        startIndex,
        limit: linkLimit,
      };
      const answeredFromProvider = async (what: string, list: () => Promise<{ items: any[]; total: number } | null>): Promise<boolean> => {
        let listed: { items: any[]; total: number } | null;
        try {
          listed = await list();
        } catch (error: any) {
          if (!hasTmdbKey(config)) {
            logger.debug(`${what} fell back to the catalogs: ${error?.message || error}`);
            return false;
          }
          logger.debug(`${what} failed: ${error?.message || error}`);
          res.status(503).json({ Message: 'Service Unavailable' });
          return true;
        }
        if (!listed) return false;
        await applyWatchedState(listed.items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
        res.json(itemList(listed.items, listed.total, startIndex));
        return true;
      };
      if (studios && !yearSet && onlyLink && (await answeredFromProvider('Studio listing', () => studioListing({ ...linkOptions, filter: studios })))) return;
      if (yearSet && !studios && onlyLink && (await answeredFromProvider(`Year listing for ${[...yearSet].join(',')}`, () => yearListing({ ...linkOptions, years: [...yearSet] })))) return;

      if (!recursive) {
        const views = await userViews(req, userUUID, serverId, config);
        res.json(itemList(views.slice(startIndex, startIndex + limit), views.length, startIndex));
        return;
      }

      // Nothing here carries an added-date, so a cross-library row is the
      // catalogs of that type walked in order, with one running offset across
      // all of them so paging does not restart at every catalog boundary.
      const wanted = includeItemTypes
        ? new Set(String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean))
        : null;

      if (wanted?.has('BoxSet')) {
        const sets = await allBoxSets(userUUID, config, serverId);
        res.json(itemList(sets.slice(startIndex, startIndex + limit), sets.length, startIndex));
        return;
      }

      let pool = (await getCatalogs(userUUID, config)).filter((catalog: any) => isBrowsable(catalog) && !requiresGenre(catalog)).filter((catalog: any) => {
        if (!wanted || !wanted.size) return true;
        const kind = collectionTypeFor(catalog.type);
        if (kind === 'movies') return wanted.has('Movie');
        if (kind === 'tvshows') return wanted.has('Series');
        return true;
      });

      // Tags and sorting apply to the titles this walk gathers; no extra catalogs are read for them.
      const tagged = wantedTags(req.query.Tags ?? req.query.tags);
      const animeShelf = tagged?.size === 1 && tagged.has(ANIME_TAG) ? pool.filter((catalog: any) => isAnimeCatalogType(catalog.type)) : [];
      if (animeShelf.length) pool = animeShelf;
      const animeItems = new WeakSet<object>();

      const collected: any[] = [];
      let passed = 0;
      const tags = profileTags(config);

      const typesKey = `${listFilterKey(includeItemTypes, officialRatings, years, studios, walkedExtra)}${excludedKey(excludedTitleIds)}`;
      await warmCatalogLengths(userUUID, pool, extras, tags, typesKey);
      // A filtered read its budget cut short, so titles may follow this page.
      let truncated = false;
      for (const catalog of pool) {
        if (collected.length >= limit) break;

        const known = knownCatalogLength(userUUID, catalog, extras, tags, typesKey);
        if (known !== undefined && passed + known <= startIndex) {
          passed += known;
          continue;
        }

        const skip = Math.max(0, startIndex - passed);
        const page = await fetchWindow(
          userUUID,
          catalog,
          skip,
          limit - collected.length,
          extras,
          withoutTitles(includeTypesFilter(catalog.type, includeItemTypes ? String(includeItemTypes) : undefined, officialRatings, years, studios, walkedExtra), excludedTitleIds),
          tags,
          typesKey
        ).catch((): Window => ({ items: [], hasMore: false }));

        const viewId = encodeJellyfinId({ k: 'view', t: catalog.type, c: catalog.id });
        for (const meta of servedOrder(page.items, page)) {
          if (!meta?.id || collected.length >= limit) continue;
          const item = metaToBaseItem(meta, catalog.type, serverId, viewId);
          if (tagged && (isAnimeCatalogType(catalog.type) || isAnimeTitle(String(meta.id), item.Type === 'Movie' ? 'movie' : 'series'))) animeItems.add(item);
          collected.push(item);
        }

        if (page.hasMore) {
          truncated = page.truncated === true;
          break;
        }
        passed += knownCatalogLength(userUUID, catalog, extras, tags, typesKey) ?? skip + page.items.length;
      }

      const across = sortItems(
        filterByIncludeTypes(collected, includeItemTypes ? String(includeItemTypes) : undefined)
          .filter((item: any) => !tagged || hasWantedTag(item, tagged, animeItems.has(item))),
        req.query.SortBy ?? req.query.sortBy,
        req.query.SortOrder ?? req.query.sortOrder
      ).slice(0, limit);
      await applyWatchedState(across, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);

      // A cross-library row ends where it stops; only a filtered read its budget cut short stays open.
      res.json(itemList(across, listTotal(startIndex, across.length, limit, { hasMore: truncated, truncated }), startIndex));
      return;
    }

    let catalog: any;
    {
      const descriptor = await decodeJellyfinId(String(parentId));

      if (descriptor && (descriptor.k === 'series' || descriptor.k === 'season')) {
        const meta = await fetchMeta(userUUID, 'series', descriptor.i);
        if (!meta) {
          res.json(itemList([], 0, startIndex));
          return;
        }
        // Episodes across a series is how a client finds the last one played.
        const wantsEpisodes =
          descriptor.k === 'season' ||
          (String(req.query.Recursive ?? req.query.recursive ?? '').toLowerCase() === 'true' &&
            String(includeItemTypes ?? '').split(',').map((t) => t.trim()).includes('Episode'));

        const played = playedFilter(req);
        const filters = [
          ...String(req.query.Filters ?? req.query.filters ?? '').split(',').map((f) => f.trim()),
          ...(played === 'played' ? ['IsPlayed'] : played === 'unplayed' ? ['IsUnplayed'] : []),
        ];
        const sortBy = String(req.query.SortBy ?? req.query.sortBy ?? '');
        const descending = String(req.query.SortOrder ?? req.query.sortOrder ?? '').toLowerCase() === 'descending';
        const applyState = async (items: any[]) =>
          applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config, {
            seriesVideos: seriesVideosOf(meta),
          });

        // Filtering on played judges every child, so only an unfiltered page is built alone.
        if (wantsEpisodes && !filters.includes('IsPlayed') && !filters.includes('IsUnplayed')) {
          const windowed = pageEpisodes(
            meta,
            descriptor.t,
            encodeSeriesId(descriptor),
            serverId,
            descriptor.k === 'season' ? descriptor.s : null,
            { sortBy, descending, startIndex, limit }
          );
          await applyState(windowed.page);
          res.json(itemList(windowed.page, windowed.total, startIndex));
          return;
        }

        const children = wantsEpisodes
          ? buildEpisodes(meta, descriptor.t, encodeSeriesId(descriptor), serverId, descriptor.k === 'season' ? descriptor.s : null)
          : await withSeasonAnimeIds(meta, buildSeasons(meta, descriptor.t, String(parentId), serverId));

        const { page, total } = await pageChildren(
          children,
          { filters, sortBy, descending, startIndex, limit },
          applyState
        );

        res.json(itemList(page, total, startIndex));
        return;
      }

      if (descriptor?.k === 'collection') {
        const collection = collectionById(config, descriptor.c);
        const sets = collection ? await boxSetsFor(userUUID, config, serverId, collection) : [];
        res.json(itemList(sets.slice(startIndex, startIndex + limit), sets.length, startIndex));
        return;
      }

      if (descriptor?.k === 'boxset') {
        const collection = collectionById(config, descriptor.c);
        const folder = folderById(collection, descriptor.f);
        if (!collection || !folder) {
          res.json(itemList([], 0, startIndex));
          return;
        }
        const wantedTypes = includeItemTypes ? String(includeItemTypes).split(',').map((t) => t.trim()) : [];
        const children = !extras.genre && (!wantedTypes.length || wantedTypes.includes('BoxSet'))
          ? await boxSetsUnder(userUUID, config, serverId, collection, folder)
          : [];
        const pageCap = envInt('JELLYFIN_LIST_PAGE_MAX', 50, 20);
        const folderLimit = limit > pageCap * 2 ? pageCap : limit;
        const ahead = children.slice(startIndex, startIndex + folderLimit);
        const titlesFrom = Math.max(0, startIndex - children.length);
        const room = folderLimit - ahead.length;
        const foldersOnly = wantedTypes.length > 0 && wantedTypes.every((t) => t === 'BoxSet');
        const page: MembersPage = foldersOnly
          ? { items: [], hasMore: false }
          : room > 0
          ? await boxSetMembers(userUUID, config, serverId, collection, folder, titlesFrom, room, includeItemTypes ? String(includeItemTypes) : undefined, extras.genre, officialRatings ? String(officialRatings) : undefined, { years, studios, extra })
          : { items: [], hasMore: true };
        await applyWatchedState(page.items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
        const items = [...ahead, ...page.items];
        // The folder's own child folders are listed before its titles, so they count towards how long it is.
        const counted = {
          ...page,
          ...(page.listed !== undefined ? { listed: page.listed + children.length } : {}),
          ...(page.length !== undefined ? { length: page.length + children.length } : {}),
        };
        res.json(itemList(items, listTotal(startIndex, items.length, folderLimit, counted), startIndex));
        return;
      }

      if (descriptor?.k === 'movie' && String(descriptor.i).startsWith('tvdbc:')) {
        const set = await fetchMeta(userUUID, 'movie', descriptor.i);
        const memberIds = [...new Set<string>((Array.isArray(set?.videos) ? set.videos : []).map((v: any) => String(v?.id || '')).filter(Boolean))];
        const members: any[] = [];
        await mapWithConcurrency(memberIds, shelfConcurrency(), async (memberId, index) => {
          const meta = await fetchMeta(userUUID, 'movie', memberId);
          if (meta) members[index] = metaToBaseItem(meta, 'movie', serverId, String(parentId));
        });
        const listed = filterByIncludeTypes(members.filter(Boolean), includeItemTypes ? String(includeItemTypes) : undefined);
        const page = listed.slice(startIndex, startIndex + limit);
        await applyWatchedState(page, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
        res.json(itemList(page, listed.length, startIndex));
        return;
      }

      if (!descriptor || descriptor.k !== 'view') {
        res.json(itemList([], 0, startIndex));
        return;
      }
      const found = await findCatalogByViewId(userUUID, config, descriptor.t, descriptor.c);
      if (!found || (String(includeItemTypes ?? '') === 'BoxSet' && !isBoxSetCatalog(found))) {
        res.json(itemList([], 0, startIndex));
        return;
      }
      catalog = found;
    }

    // A few catalogs list nothing without a genre; a browsing client never sends one.
    if (!extras.genre && (await needsDefaultGenre(userUUID, catalog, profileTags(config)))) {
      const genreExtra = (catalog.extra ?? []).find((e: any) => e?.name === 'genre' && e?.default);
      if (genreExtra) extras.genre = String(genreExtra.default);
    }

    // A library that needs a genre lists nothing until one is picked.
    if (!extras.genre && requiresGenre(catalog)) {
      res.json(itemList([], 0, startIndex));
      return;
    }

    const descendantKinds = libraryDescendantsOn() && holdsShows(catalog) ? descendantKindsAsked(req.query) : null;
    if (descendantKinds) {
      try {
        const { items, total } = await libraryDescendants(
          { userUUID, config, serverId, catalog, extras, excluded: excludedTitleIds },
          {
            kinds: descendantKinds,
            sortBy: req.query.SortBy ?? req.query.sortBy,
            sortOrder: req.query.SortOrder ?? req.query.sortOrder,
            startIndex,
            limit: Math.min(Math.max(0, qInt(req, 'Limit', DESCENDANTS_PAGE_MAX)), DESCENDANTS_PAGE_MAX),
          }
        );
        await applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
        res.json(itemList(items, total, startIndex));
      } catch (error: any) {
        if (!(error instanceof LibraryUnavailable)) throw error;
        logger.warn(`Seasons and episodes of a library failed: ${error.message}`);
        res.status(503).json({ Message: 'Service Unavailable' });
      }
      return;
    }

    // A grid asking for hundreds at once is answered a folder page at a time, as
    // collection folders are, and reads on by the count; a row is filled as asked.
    const pageCap = envInt('JELLYFIN_LIST_PAGE_MAX', 50, 20);
    const pageLimit = limit > pageCap * 2 ? pageCap : limit;

    const played = await playedPick(req, userUUID, config, catalog.type, serverId, String(parentId));
    const favourite = favouritePick(req, userUUID, config, catalog.type, serverId, String(parentId));
    const resumable = await resumablePick(req, userUUID, config, catalog.type, serverId, String(parentId));
    const narrows = includeItemTypes && (!typesNarrowNothing(catalog, String(includeItemTypes)) || await holdsFilmsAndShows(userUUID, catalog, extras, profileTags(config)));
    const walkedTypes = narrows ? String(includeItemTypes) : undefined;
    const window = await fetchWindow(
      userUUID,
      catalog,
      startIndex,
      pageLimit,
      extras,
      withoutTitles(includeTypesFilter(catalog.type, walkedTypes, officialRatings, years, studios, extra), excludedTitleIds),
      profileTags(config),
      `${listFilterKey(walkedTypes, officialRatings, years, studios, extra)}${excludedKey(excludedTitleIds)}${played.key}${favourite.key}${resumable.key}`,
      chainPicks(played.pick, favourite.pick, resumable.pick)
    );

    const items = servedOrder(window.items, window)
      .filter((meta: any) => meta && meta.id)
      .map((meta: any) => metaToBaseItem(meta, catalog.type, serverId, String(parentId)));
    if (isLandscapeCatalog(config, catalog)) showLandscape(items);

    const filtered = filterByIncludeTypes(items, includeItemTypes ? String(includeItemTypes) : undefined)
      .slice(0, pageLimit);

    const total = listTotal(startIndex, filtered.length, pageLimit, window);

    await applyWatchedState(filtered, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
    res.json({ ...itemList(filtered, total, startIndex), ...(window.capped ? { FilterComplete: false } : {}) });
  });

  const genreNeeded = new Map<string, boolean>();
  const needsDefaultGenre = async (userUUID: string, catalog: any, tags: string[]): Promise<boolean> => {
    const genreExtra = (catalog.extra ?? []).find((e: any) => e?.name === 'genre' && e?.default && e.default !== 'None');
    if (!genreExtra) return false;

    const key = `${catalog.type}|${catalog.id}|${tags.join(',')}`;
    const known = genreNeeded.get(key);
    if (known !== undefined) return known;

    const probe = await fetchWindow(userUUID, catalog, 0, 1, {}, undefined, tags);
    const needed = probe.items.length === 0;
    genreNeeded.set(key, needed);
    return needed;
  };

  const clientFor = (req: any, config: any): StreamClient | undefined =>
    streamClient(`${req.params.userUUID}:${profileKey(config)}`, clientInfo(req), req.get?.('user-agent'));

  const limitedSources = new WeakSet<any>();

  const resolveMediaSources = async (
    req: any,
    descriptor: any,
    runtimeTicks: number | null,
    refresh = false,
    support: PlaySupport = {}
  ): Promise<any[]> => {
    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode')) return [];
    const stremioId = stremioIdFor(descriptor);
    if (!stremioId) return [];
    const tracks = trackChoiceFor(req, descriptor);
    return resolveSourcesFor(req, descriptor.k === 'movie' ? 'movie' : 'series', stremioId, runtimeTicks, { live: false, refresh, support, tracks });
  };

  const trackPreferences = (req: any): Promise<TrackPreferences> =>
    trackPreferencesFor(req.params.userUUID, req.jellyfin?.profileId ?? null, req.jellyfin?.config);

  const trackChoiceFor = async (req: any, descriptor: any): Promise<TrackChoice> => {
    const preferences = await trackPreferences(req);
    if (!usesOriginalLanguage(preferences)) return { preferences, original: null };
    const meta = await fetchMeta(req.params.userUUID, descriptor.k === 'movie' ? 'movie' : 'series', descriptor.i).catch(() => null);
    return { preferences, original: meta ? originalLanguage(meta) : null };
  };

  const resolveSourcesFor = async (
    req: any,
    stremioType: string,
    stremioId: string,
    runtimeTicks: number | null,
    { live, cache = !live, refresh = false, support = {}, tracks }: { live: boolean; cache?: boolean; refresh?: boolean; support?: PlaySupport; tracks?: Promise<TrackChoice> }
  ): Promise<any[]> => {
    const config = await loadConfig(req);
    const base = normaliseStreamBase(config?.jellyfinStreamUrl || '');
    if (!base) {
      logger.warn(`No stream addon configured for ${req.params.userUUID}: it will show no streams for anything`);
      return [];
    }

    const client = clientFor(req, config);
    const cacheKey = `${streamCacheKey(req.params.userUUID, profileKey(config), stremioType, stremioId, client)}${cache ? '' : `:${addonHash(base)}`}`;

    const streams =
      (refresh || !cache ? undefined : recallStreams(cacheKey)) ??
      (await coalesce(cacheKey, async () => {
        const fetched = await fetchStreams(base, stremioType, stremioId, client);
        if (fetched.streams.length && cache) rememberStreams(cacheKey, fetched.streams);
        if (fetched.failure) rememberFailure(cacheKey, fetched.failure);
        return fetched.streams;
      }));

    const choice = await tracks;
    const seen = new Set<string>();
    const sources: any[] = [];
    const notices: any[] = [];
    const cap = maxMediaSources();
    const liveIds = cache ? null : liveSourceIds(stremioType, stremioId);
    for (const stream of streams) {
      if (sources.length >= cap && canPlay(stream, support)) continue;
      const playable = toPlayable(stream, support);
      if (!playable) {
        if (!streamNoticesOffered()) continue;
        const notice = toNotice(stream);
        if (!notice || seen.has(notice.id)) continue;
        seen.add(notice.id);
        notices.push(placeholderMediaSource(notice.id, notice.name));
        continue;
      }
      if (liveIds) {
        const id = liveIds(playable);
        if (!id) continue;
        playable.id = id;
      } else {
        if (seen.has(playable.id)) continue;
        seen.add(playable.id);
        if (!playable.torrent && !playable.usenet) rememberIssued(playable.id, playable.url, playable.durationMs);
      }
      const source = mediaSourceFor(playable, runtimeTicks, { live, channel: !cache, original: choice?.original });
      if (choice) source.DefaultAudioStreamIndex = defaultAudioIndex(source.MediaStreams, choice.preferences, choice.original);
      if (playable.needs) limitedSources.add(source);
      sources.push(source);
    }

    logger.debug(`Streams ${stremioType}/${stremioId}: ${streams.length} offered, ${sources.length} kept, ${notices.length} to read`);
    if (streams.length && !sources.length && !notices.length) rememberFailure(cacheKey, 'No playable stream for this title');
    return [...sources, ...notices];
  };

  // What the picker says when a resolve leaves nothing to list.
  const streamFailure = async (req: any, descriptor: any): Promise<string> => {
    const stremioId = stremioIdFor(descriptor);
    const stremioType = descriptor.k === 'movie' ? 'movie' : 'series';
    const config = await loadConfig(req);
    const key = streamCacheKey(req.params.userUUID, profileKey(config), stremioType, stremioId, clientFor(req, config));
    return recallFailure(key) ?? 'No streams found for this title';
  };

  /**
   * Real sources replace the placeholder, and the item mirrors the default
   * source's tracks and container: a client reads those off the item, not only
   * off the source.
   */
  // A single item carries its versions inline, as a real server's does: a
  // client builds its picker from them and asks PlaybackInfo only to play. The
  // page is not held past the budget; the placeholder stays when it runs out.
  // A client asking for MediaSources plays nothing without them.
  const asksForSources = (req: any): boolean =>
    /\bMediaSources\b/i.test(String(req.query?.Fields ?? req.query?.fields ?? ''));

  // Instance rule first; on resolves streams when a title opens.
  const resolveOnOpen = async (req: any): Promise<boolean> => {
    const mode = String(require('../settingsService').getSetting('JELLYFIN_RESOLVE_ON_OPEN') || 'user');
    if (mode === 'always') return true;
    if (mode === 'never') return false;
    return (await loadConfig(req))?.jellyfinResolveOnOpen === true;
  };

  const streamsKnown = async (req: any, descriptor: any): Promise<'cached' | 'fetching' | null> => {
    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode')) return null;
    const stremioId = stremioIdFor(descriptor);
    if (!stremioId) return null;
    const type = descriptor.k === 'movie' ? 'movie' : 'series';
    const config = await loadConfig(req);
    return streamsState(streamCacheKey(req.params.userUUID, profileKey(config), type, stremioId, clientFor(req, config)));
  };

  const attachSourcesInTime = async (req: any, item: any, descriptor: any, itemId: string): Promise<void> => {
    if (req.params?.listed && !req.params?.lookup) return;
    const asked = req.params?.forceSources || asksForSources(req);
    const known = asked ? null : await streamsKnown(req, descriptor);
    const on = asked || known === 'cached' || req.params?.listed ? false : await resolveOnOpen(req);
    if (asked || known === 'cached' || (on && known === 'fetching')) {
      await attachSources(req, item, descriptor, itemId).catch((error: any) =>
        logger.debug(`Sources for ${itemId} unavailable: ${error?.message || error}`)
      );
      return;
    }
    if (on) {
      void resolveMediaSources(req, descriptor, item.RunTimeTicks ?? null).catch((error: any) =>
        logger.debug(`Background sources for ${itemId} unavailable: ${error?.message || error}`)
      );
    }
  };

  // Subtitle addons answer IMDb ids, so an anime id is spelled that way first,
  // through the same anidb pivot the watch tracking uses.
  const imdbVideoId = async (videoId: string, type: 'movie' | 'series', config: any = {}): Promise<string> => {
    if (videoId.startsWith('tt')) return videoId;
    const idMapper: any = require('../id-mapper');
    const parsed = parseStremioId(videoId);
    if (!parsed) return videoId;
    if (type === 'series') {
      const { videoIdAliases } = require('./aliases');
      const imdb = (await videoIdAliases(videoId, config)).find((alias: string) => alias.startsWith('tt'));
      return imdb ?? videoId;
    }
    const numeric = parseInt(parsed.base.split(':')[1], 10);
    const mapping =
      parsed.idType === 'kitsu' ? idMapper.getMappingByKitsuId(numeric)
      : parsed.idType === 'mal' ? idMapper.getMappingByMalId(numeric) ?? { type: 'MOVIE', mal_id: numeric }
      : parsed.idType === 'anilist' ? idMapper.getMappingByAnilistId(numeric)
      : null;
    const imdb = idMapper.filmIdsFor(mapping).imdbId;
    return imdb ? String(imdb) : videoId;
  };

  const subtitleKey = (userUUID: string, itemId: string, sourceId: string): string =>
    `${userUUID}:${normaliseJellyfinId(itemId)}:${normaliseJellyfinId(sourceId)}`;

  /**
   * Subtitle files a client can fetch, as external streams after the embedded
   * ones: those the stream carries, and for the source being played, those the
   * stream addon finds for that file. The route serves them by the index sent.
   */
  const attachExternalSubtitles = async (
    req: any,
    itemId: string,
    sources: any[],
    opts: { profile?: any; addonFor?: string | null }
  ): Promise<void> => {
    const userUUID = req.params.userUUID;
    const token = req.jellyfin?.token ? `?api_key=${encodeURIComponent(req.jellyfin.token)}` : '';
    const client = clientInfo(req).client;
    const config = await loadConfig(req);
    const base = normaliseStreamBase(config?.jellyfinStreamUrl || '');
    const preferences = await trackPreferences(req);
    const preferred: PreferredLanguages = {
      languages: preferences.subtitleLanguages,
      perLanguage: envInt('JELLYFIN_SUBTITLES_PER_PREFERRED_LANGUAGE', 10, 1),
    };

    for (const source of sources) {
      const file = fileFor(source);
      const tracks: SubtitleTrack[] = [...file.subtitles];
      const wantsAddon = opts.addonFor && normaliseJellyfinId(source.Id) === normaliseJellyfinId(opts.addonFor);
      if (wantsAddon && base) {
        const descriptor = await decodeJellyfinId(itemId);
        const videoId = descriptor ? stremioIdFor(descriptor) : null;
        if (videoId) {
          const type = descriptor.k === 'movie' ? 'movie' : 'series';
          const seen = new Set(tracks.map((t) => t.url));
          for (const track of await fetchAddonSubtitles(base, type, await imdbVideoId(videoId, type, config ?? {}), file.hints, streamUserAgent())) {
            if (!seen.has(track.url)) tracks.push(track);
          }
        }
      }
      if (!tracks.length) continue;

      // A subtitle addon answers with dozens of files per language; a menu wants a few of each,
      // and more of the languages the profile reads.
      const kept = pickStreamFirst(
        tracks.map((track) => {
          const language = subtitleLanguage(track.lang, languageCode, track.langCode);
          return { ...track, language, languageLabel: subtitleLanguageName(track.lang, languageName(language), track.langCode) };
        }),
        envInt('JELLYFIN_SUBTITLES_PER_LANGUAGE', 3, 1),
        envInt('JELLYFIN_SUBTITLES_MAX', 40, 1),
        (track) => track.languageLabel,
        preferred
      );

      const streams: any[] = Array.isArray(source.MediaStreams) ? source.MediaStreams : [];
      const start = streams.length;
      const titles = subtitleMenuTitles(kept, (track) => track.languageLabel);
      kept.forEach((track, i) => {
        const index = start + i;
        const format = subtitleFormatFor(opts.profile, client, subtitleExtensionOf(track.url));
        const url = `/Videos/${itemId}/${source.Id}/Subtitles/${index}/0/Stream.${format}${token}`;
        const { title, displayTitle } = titles[i];
        streams.push({
          Type: 'Subtitle',
          Index: index,
          Codec: subtitleCodecFor(format),
          Language: track.language,
          Title: title,
          DisplayTitle: displayTitle,
          IsDefault: false,
          IsForced: !!track.forced,
          IsHearingImpaired: !!track.hearingImpaired,
          IsOriginal: false,
          IsInterlaced: false,
          IsExternal: true,
          IsExternalUrl: false,
          IsTextSubtitleStream: true,
          SupportsExternalStream: true,
          DeliveryMethod: 'External',
          DeliveryUrl: url,
          Path: url,
        });
      });
      source.MediaStreams = streams;
      rememberOffered(subtitleKey(userUUID, itemId, source.Id), kept, start);
    }
    for (const source of sources) {
      if (source.Type !== 'Placeholder') source.DefaultSubtitleStreamIndex = defaultSubtitleIndex(source.MediaStreams, source.DefaultAudioStreamIndex, preferences);
    }
  };

  const attachSources = async (
    req: any,
    item: any,
    descriptor: any,
    itemId: string
  ): Promise<void> => {
    const resolved = await withDefaultSourceId(
      await groupOrdered(req, itemId, await resolveMediaSources(req, descriptor, item.RunTimeTicks ?? null)),
      itemId,
      req
    );
    if (!resolved.length) {
      if (!Array.isArray(item.MediaSources) || !item.MediaSources.length) return;
      const reason = placeholderMediaSource(item.MediaSources[0].Id, await streamFailure(req, descriptor));
      item.MediaSources = [reason, ...item.MediaSources.slice(1)];
      item.MediaStreams = reason.MediaStreams;
      return;
    }
    await attachExternalSubtitles(req, itemId, resolved, {});

    item.MediaSources = resolved;
    item.MediaStreams = resolved[0].MediaStreams;
    item.Container = resolved[0].Container;
    if (resolved.length > 1) item.MediaSourceCount = resolved.length;
  };

  /**
   * A client picks the source whose Id matches the item's own, so the default
   * one has to carry the item guid rather than its own hash or nothing is
   * selectable.
   */
  const withDefaultSourceId = async (sources: any[], itemId: string, req?: any): Promise<any[]> => {
    const first = sources.findIndex((source) => !limitedSources.has(source));
    if (first < 0) return sources;
    const id = normaliseJellyfinId(itemId);
    // A play report then names the item, not the hash the duration sits under.
    const ms = await recallDuration(sources[first].Id).catch(() => null);
    if (ms) rememberDuration(id, ms);
    else forgetDuration(id);
    if (req) {
      const config = await loadConfig(req).catch(() => null);
      await noteDefaultSource(id, req.params.userUUID, profileKey(config), String(sources[first].Id ?? '')).catch(() => undefined);
    }
    return sources.map((source, index) =>
      index === first ? { ...source, Id: id, ETag: id } : source
    );
  };

  // Before withDefaultSourceId, so the release a SyncPlay group plays is the one given the item's id.
  const groupOrdered = async (req: any, itemId: string, sources: any[]): Promise<any[]> => {
    const config = await loadConfig(req).catch(() => null);
    if (!config || config.jellyfinMatchReleases === false || !sources.length) return sources;
    try {
      // Same rule withDefaultSourceId uses to pick the source given the item's id.
      return await preferGroupRelease(syncPlay, await memberFor(req, syncPlay), config, itemId, sources, (s) => !limitedSources.has(s));
    } catch {
      return sources;
    }
  };

  // A request naming the item by its own id gets the file PlaybackInfo gave that id,
  // not one picked again from group state that may have moved on since.
  const sameDefault = async (req: any, itemId: string, sources: any[]): Promise<any[]> => {
    const config = await loadConfig(req).catch(() => null);
    return recordedDefaultFirst(normaliseJellyfinId(itemId), req.params.userUUID, profileKey(config), sources).catch(() => sources);
  };

  const unwrapMarker = async (itemId: string): Promise<{ itemId: string; descriptor: any }> => {
    const descriptor = await decodeJellyfinId(itemId);
    if (descriptor?.k === 'marker') return { itemId: descriptor.i, descriptor: await decodeJellyfinId(descriptor.i) };
    return { itemId, descriptor };
  };

  const requestedSource = async (value: unknown): Promise<string | undefined> => {
    if (typeof value !== 'string' || !value) return undefined;
    return (await decodeJellyfinId(value))?.k === 'marker' ? undefined : value;
  };

  const liveTv: HandlerDeps = {
    ...liveTvGate,
    encodeId: encodeJellyfinId,
    encodeProgramId,
    decodeLiveId,
    rememberImages,
    imageTag,
    placeholderMediaSource,
    collectionFolder,
    emptyUserData: EMPTY_USER_DATA,
    itemList,
    serverName: SERVER_NAME,
    now: Date.now,
    loadConfig,
    profileFor: async (req: any) => sessionProfile(req, await loadConfig(req)),
    serverIdFor,
    profileKey,
    favourites: {
      list: (userUUID: string, key: string) => database.listChannelFavourites(userUUID, key),
      set: (userUUID: string, key: string, channel: string, on: boolean) => database.setChannelFavourite(userUUID, key, channel, on),
    },
    resolveSourcesFor,
    seriesTitle: async (req: any, id: string) => {
      const descriptor = await decodeJellyfinId(id);
      if (descriptor?.k !== 'series') return null;
      const meta = await fetchMeta(req.params.userUUID, 'series', descriptor.i).catch(() => null);
      return meta?.name || null;
    },
  };

  const outsideViewingHours = async (req: any): Promise<boolean> => {
    const config = await loadConfig(req);
    if (!config) return false;
    return !playbackAllowed(sessionProfile(req, config).viewingHours, viewingTimeZone(config));
  };

  const liveDescriptor = async (itemId: string, descriptor: any): Promise<any> => {
    const decoded = descriptor ?? (await decodeLiveId(itemId));
    return decoded?.k === 'channel' || decoded?.k === 'program' ? decoded : null;
  };

  const livePinScope = (req: any, base: string): string => pinScope(req.params.userUUID, req.jellyfin?.profileId, base);

  const playLive = async (req: any, res: any, rawId: string, descriptor: any) => {
    const itemId = normaliseJellyfinId(rawId);
    const allowed = await liveAllowed(req, liveTv);
    if (!allowed) {
      res.status(404).json({ MediaSources: [], PlaySessionId: '', ErrorCode: 'NotAllowed' });
      return;
    }
    if (await outsideViewingHours(req)) {
      res.json({ MediaSources: [], PlaySessionId: randomUUID(), ErrorCode: 'NotAllowed' });
      return;
    }
    const played = await livePlayback(req, liveTv, descriptor);
    if (!played || 'status' in played) {
      const answer: any = played ?? { status: 404, body: { Message: 'Item not found' } };
      res.status(answer.status).json(answer.body);
      return;
    }
    const withIds = asDefault(played.sources, itemId, (source) => limitedSources.has(source));
    livePins.remember(livePinScope(req, allowed.base), itemId, withIds);
    const requested = await requestedSource(req.query.MediaSourceId ?? req.query.mediaSourceId ?? req.body?.MediaSourceId);
    let sources = withIds;
    if (requested && normaliseJellyfinId(requested) !== itemId) {
      const picked = sourcesNamed(withIds, normaliseJellyfinId(requested));
      if (picked.length) sources = picked;
    }
    if (!sources.length) {
      res.json({ MediaSources: [], PlaySessionId: randomUUID(), ErrorCode: 'NoCompatibleStream' });
      return;
    }
    res.json({ MediaSources: sources, PlaySessionId: issuePlaySession(req, itemId) });
  };

  const streamLive = async (req: any, res: any, rawId: string, descriptor: any) => {
    const itemId = normaliseJellyfinId(rawId);
    const allowed = /\/Download$/i.test(String(req.path)) ? null : await liveAllowed(req, liveTv);
    if (!allowed) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }
    if (await outsideViewingHours(req)) {
      res.status(403).json({ Message: "Outside this user's viewing hours" });
      return;
    }
    const requested = await requestedSource(req.query.MediaSourceId ?? req.query.mediaSourceId);
    const wantedId = requested ? normaliseJellyfinId(requested) : null;
    const scope = livePinScope(req, allowed.base);
    const pinned = livePins.recall(scope, itemId, wantedId);
    if (pinned) {
      res.redirect(302, pinned);
      return;
    }
    const played = await livePlayback(req, liveTv, descriptor);
    if (!played || 'status' in played) {
      const answer: any = played ?? { status: 404, body: { Message: 'Item not found' } };
      res.status(answer.status).json(answer.body);
      return;
    }
    const sources = asDefault(played.sources, itemId, (source) => limitedSources.has(source));
    livePins.remember(scope, itemId, sources);
    const chosen = pickLive(sources, itemId, wantedId);
    if (!chosen) {
      res.status(404).json({ Message: wantedId ? 'Media source not found' : 'No playable stream' });
      return;
    }
    res.redirect(302, chosen.Path);
  };

  const aboveCap = async (req: any, descriptor: any): Promise<boolean> => {
    const config = await loadConfig(req);
    if (!hasAgeRatingCap(config)) return false;
    if (descriptor.k === 'movie') {
      const meta = await fetchMeta(req.params.userUUID, 'movie', descriptor.i);
      return Boolean(meta) && !keepsUnderProfileCap(config)({ Type: 'Movie', ...ratingFields(meta) });
    }
    const found = await seriesForEpisode(req.params.userUUID, config, descriptor);
    return Boolean(found) && !keepsUnderProfileCap(config)({ Type: 'Series', ...ratingFields(found!.meta) });
  };

  const playbackHandler = async (req: any, res: any) => {
    const { itemId, descriptor } = await unwrapMarker(String(req.params.itemId));
    const live = await liveDescriptor(itemId, descriptor);
    if (live) {
      await playLive(req, res, itemId, live);
      return;
    }

    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode') || (await aboveCap(req, descriptor))) {
      res.status(404).json({ MediaSources: [], PlaySessionId: '', ErrorCode: 'NotAllowed' });
      return;
    }

    if (await outsideViewingHours(req)) {
      res.json({ MediaSources: [], PlaySessionId: randomUUID(), ErrorCode: 'NotAllowed' });
      return;
    }

    const requested = await requestedSource(req.query.MediaSourceId ?? req.query.mediaSourceId ?? req.body?.MediaSourceId);
    // A named version keeps the list it came from.
    const named = typeof requested === 'string' && !!requested && normaliseJellyfinId(requested) !== normaliseJellyfinId(itemId);
    const all = await resolveMediaSources(req, descriptor, null, req.body?.Refresh === true && !named, playSupportOf(req.body));
    const withIds = await withDefaultSourceId(named ? all : await groupOrdered(req, itemId, all), itemId, req);

    let sources = withIds;
    if (typeof requested === 'string' && requested && normaliseJellyfinId(requested) !== normaliseJellyfinId(itemId)) {
      const picked = withIds.filter((s: any) => normaliseJellyfinId(s.Id) === normaliseJellyfinId(requested));
      if (picked.length) sources = picked;
    }
    if (descriptor.k === 'movie') noteFilmVersion(req, itemId, sources !== withIds ? sources[0].Id : null);

    if (!sources.length) {
      res.json({ MediaSources: [], PlaySessionId: randomUUID(), ErrorCode: 'NoCompatibleStream' });
      return;
    }

    // A segments request names the item and follows this, so the item's length is the picked version's.
    if (sources[0].Id !== normaliseJellyfinId(itemId)) {
      const ms = await recallDuration(sources[0].Id).catch(() => null);
      if (ms) rememberDuration(normaliseJellyfinId(itemId), ms);
      else forgetDuration(normaliseJellyfinId(itemId));
    }

    // SkipSubtitles: the client starts without the addon's subtitles and asks for them once playing.
    await attachExternalSubtitles(req, itemId, sources, {
      profile: req.body?.DeviceProfile,
      addonFor: req.body?.SkipSubtitles === true ? null : sources[0].Id,
    });
    res.json({ MediaSources: sources, PlaySessionId: issuePlaySession(req, itemId, sources) });
  };

  const sendSubtitle = (res: any, converted: NonNullable<Awaited<ReturnType<typeof subtitleBody>>>): void => {
    res.set('Content-Type', converted.contentType);
    res.set('Cache-Control', converted.cacheable === false ? 'no-store' : 'private, max-age=3600');
    res.send(converted.body);
  };

  const subtitleHandler = async (req: any, res: any) => {
    const { itemId, descriptor } = await unwrapMarker(String(req.params.itemId));
    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode')) {
      res.status(404).end();
      return;
    }
    const userUUID = req.params.userUUID;
    const sourceId = String(req.params.mediaSourceId);
    const index = parseInt(String(req.params.index), 10);
    const format = formatOf(String(req.params.format));

    // A player asks for every subtitle at once, so the list it was sent answers without resolving the streams again.
    const key = subtitleKey(userUUID, itemId, sourceId);
    let sent = recallOffered(key);
    if (!sent) {
      const sources = await withDefaultSourceId(await sameDefault(req, itemId, await resolveMediaSources(req, descriptor, null, false, FULL_SUPPORT)), itemId);
      const source = sources.find((s: any) => normaliseJellyfinId(s.Id) === normaliseJellyfinId(sourceId));
      if (!source) {
        res.status(404).end();
        return;
      }
      const embedded = Array.isArray(source.MediaStreams) ? source.MediaStreams.length : 0;
      await attachExternalSubtitles(req, itemId, [source], { addonFor: source.Id });
      sent = recallOffered(key) ?? { tracks: [], start: embedded };
    }
    const track = sent.tracks[index - sent.start];
    if (!track) {
      res.status(404).end();
      return;
    }

    const converted = await subtitleBody(track.url, format);
    if (!converted) {
      res.status(502).end();
      return;
    }
    sendSubtitle(res, converted);
  };

  router.get(SUBTITLE_PATHS, subtitleHandler);

  router.post('/Items/:itemId/ChooseFile', async (req: any, res: any) => {
    const files = Array.isArray(req.body?.Files) ? req.body.Files : null;
    const { descriptor } = await unwrapMarker(String(req.params.itemId));
    if (!files || !descriptor) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }
    if (descriptor.k !== 'episode') {
      res.json({ Index: null });
      return;
    }
    const meta = await fetchMeta(req.params.userUUID, 'series', descriptor.i).catch(() => null);
    const video = meta ? await videoForEpisode(meta, descriptor, (await loadConfig(req)) ?? {}) : null;
    const season = Number.isInteger(video?.season) ? video.season : descriptor.s;
    const episode = Number.isInteger(video?.episode) ? video.episode : descriptor.e;
    const index = episodeFileIndex(
      files.map((file: any) => ({ name: String(file?.Name ?? ''), size: Number(file?.Size) || 0 })),
      { season, episode, absolute: meta ? absoluteNumberOf(Array.isArray(meta.videos) ? meta.videos : [], season, episode) : null }
    );
    res.json({ Index: index });
  });

  // Some clients never fetch the URL a MediaSource carries: they ask the server
  // for the video and expect to be sent on.
  const videoStreamHandler = async (req: any, res: any) => {
    const { itemId, descriptor } = await unwrapMarker(String(req.params.itemId));
    const live = await liveDescriptor(itemId, descriptor);
    if (live) {
      await streamLive(req, res, itemId, live);
      return;
    }
    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode') || (await aboveCap(req, descriptor))) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }

    if (/\/Download$/i.test(String(req.path))) {
      const config = await loadConfig(req);
      if (config && sessionProfile(req, config).downloads === false) {
        res.status(403).json({ Message: 'Downloads are turned off for this user' });
        return;
      }
    }
    if (await outsideViewingHours(req)) {
      res.status(403).json({ Message: 'Outside this user\'s viewing hours' });
      return;
    }

    const requested = await requestedSource(req.query.MediaSourceId ?? req.query.mediaSourceId);
    const wantedId = typeof requested === 'string' && requested ? normaliseJellyfinId(requested) : null;

    // A source the client already holds is sent to the URL it was issued with.
    // The stream addon's URL stands on its own, so nothing is resolved again: a
    // fresh search can come back without the file, and did, mid-playback.
    // Pins are kept for every title at once, so a play session reaches only those it was given.
    const pinsReached = req.jellyfin.playSession?.sourceIds.includes(wantedId) ?? true;
    if (wantedId && wantedId !== normaliseJellyfinId(itemId) && pinsReached) {
      const pinned = await recallIssued(wantedId);
      if (pinned) {
        const ms = await recallDuration(wantedId).catch(() => null);
        if (ms) rememberDuration(normaliseJellyfinId(itemId), ms);
        else forgetDuration(normaliseJellyfinId(itemId));
        res.redirect(302, pinned);
        return;
      }
    }

    // No pin for it, so it is resolved: a client that never called PlaybackInfo
    // or has outlived the pin gets the source matched from a fresh list.
    const sources = await withDefaultSourceId(await sameDefault(req, itemId, await resolveMediaSources(req, descriptor, null)), itemId);
    if (!sources.length) {
      res.status(404).json({ Message: 'No playable stream' });
      return;
    }

    const wanted = wantedId
      ? sources.find((s: any) => normaliseJellyfinId(s.Id) === wantedId)
      : undefined;

    if (wantedId && !wanted) {
      logger.debug(`Source ${requested} is no longer offered for ${itemId}`);
      res.status(404).json({ Message: 'Media source not found' });
      return;
    }

    const chosen = wanted ?? sources[0];
    if (!chosen?.Path) {
      res.status(404).json({ Message: 'No playable stream' });
      return;
    }

    logger.debug(`Redirecting ${itemId} to its source`);
    res.redirect(302, chosen.Path);
  };

  registerIntros(router, {
    loadConfig,
    isPlayableFilm: async (req, rawId) => {
      const { descriptor } = await unwrapMarker(rawId);
      return descriptor?.k === 'movie' && !(await aboveCap(req, descriptor)) && !(await outsideViewingHours(req));
    },
    filmVersions: async (req, rawId) => {
      const { itemId, descriptor } = await unwrapMarker(rawId);
      const sources = await groupOrdered(req, itemId, await resolveMediaSources(req, descriptor, null));
      // Tags are held by release id, which the default version trades for the film's.
      const tags = sources.map((source) => visualTagsOf(String(source.Id ?? '')));
      return (await withDefaultSourceId(sources, itemId, req)).map((source, index) => ({ source, visualTags: tags[index] }));
    },
    serverIdFor,
  });

  registerThemeSongs(router, {
    loadConfig,
    titleOf: async (req, rawId) => {
      const { descriptor } = await unwrapMarker(rawId);
      const titled = descriptor && ['movie', 'series', 'season', 'episode'].includes(descriptor.k);
      return titled && !(await aboveCap(req, descriptor)) ? descriptor : null;
    },
    serverIdFor,
  });

  router.get(VIDEO_PATHS, videoStreamHandler);

  router.get('/Items/:itemId/PlaybackInfo', playbackHandler);
  router.post('/Items/:itemId/PlaybackInfo', playbackHandler);
  router.get('/Items/:itemId/MediaSources', async (req: any, res: any) => {
    const captured: any[] = [];
    await playbackHandler(req, {
      json: (body: any) => captured.push(body),
      status: () => ({ end: () => undefined, json: () => undefined }),
    });
    res.json(captured[0]?.MediaSources ?? []);
  });

  const genreOptionsFor = async (req: any, parentId: any): Promise<{ catalog: any; genres: string[] }> => {
    const config = await loadConfig(req);
    if (!config || !parentId) return { catalog: null, genres: [] };

    const descriptor = await decodeJellyfinId(String(parentId));
    if (descriptor?.k === 'boxset') {
      const folder = folderById(collectionById(config, descriptor.c), descriptor.f);
      return folder ? boxSetGenres(req.params.userUUID, config, folder) : { catalog: null, genres: [] };
    }
    if (!descriptor || descriptor.k !== 'view') return { catalog: null, genres: [] };

    const catalog = await findCatalogByViewId(req.params.userUUID, config, descriptor.t, descriptor.c);
    if (!catalog) return { catalog: null, genres: [] };

    const extra = (catalog.extra ?? []).find((e: any) => e?.name === 'genre');
    const options = Array.isArray(extra?.options) ? extra.options : [];
    return {
      catalog,
      genres: options.filter((g: any) => typeof g === 'string' && g),
    };
  };

  // Each catalog returns its own ranked list, so results are interleaved rather
  // than concatenated: one catalog's weak matches would bury another's best.
  const isoDate = (value: any): string | null => {
    const at = Date.parse(String(value ?? ''));
    return Number.isFinite(at) ? new Date(at).toISOString() : null;
  };
  const personItem = (id: string, serverId: string, name: string, person: any): any => {
    const bare = normaliseJellyfinId(id);
    if (person?.photo) rememberImages(serverId, bare, { primary: person.photo });
    return {
      Name: person?.name || name,
      SortName: sortNameFor(person?.name || name),
      Id: bare,
      ServerId: serverId,
      Type: 'Person',
      Overview: person?.biography || '',
      PremiereDate: isoDate(person?.birthday),
      EndDate: isoDate(person?.deathday),
      ProductionLocations: person?.birthplace ? [person.birthplace] : [],
      // Not a Jellyfin field: the PersonTypes value a filmography opens on.
      KnownForType: person?.knownFor ?? undefined,
      ImageTags: person?.photo ? { Primary: imageTag(person.photo) } : {},
      BackdropImageTags: [],
      UserData: { ...EMPTY_USER_DATA, Key: bare, ItemId: bare },
    };
  };

  const peopleMatching = async (config: any, serverId: string, term: string): Promise<any[]> => {
    const person = await personByName(config, term).catch(() => null);
    if (!person) return [];
    const id = encodeJellyfinId({ k: 'person', n: person.name, s: person.source, x: person.id });
    return [personItem(id, serverId, person.name, person)];
  };

  const personItems = async (
    userUUID: string,
    config: any,
    serverId: string,
    personId: string,
    includeItemTypes: any,
    personTypes: string[],
    startIndex: number,
    take: number,
    ascending = false
  ): Promise<{ items: any[]; total: number; next: number }> => {
    const descriptor = await decodeJellyfinId(personId);
    if (!descriptor || descriptor.k !== 'person') return { items: [], total: 0, next: startIndex };
    const person = await resolvePerson(config, descriptor);
    if (!person) return { items: [], total: 0, next: startIndex };
    const wanted = includeItemTypes ? String(includeItemTypes) : undefined;
    const newest = (await personCredits(config, person)).filter(
      (meta: any) =>
        (!wanted || wanted.split(',').map((t) => t.trim()).includes(meta.type === 'movie' ? 'Movie' : 'Series')) &&
        (!personTypes.length || personTypes.some((kind) => meta._personTypes.includes(kind)))
    );
    const listed = ascending
      ? [...newest.filter(hasCreditDate).reverse(), ...newest.filter((meta: any) => !hasCreditDate(meta))]
      : newest;
    const page = listed.slice(startIndex, startIndex + take);
    const cards = await titleCards(config, userUUID, page);
    const items = cards.map((card: any, i: number) => metaToBaseItem(card, page[i].type, serverId, null)).filter(keepsUnderProfileCap(config));
    await applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
    // The profile's cap thins a page after it is cut, so the next one starts past what was read, not what is shown.
    return { items, total: listed.length, next: startIndex + page.length };
  };

  const searchAcross = async (
    userUUID: string,
    config: any,
    serverId: string,
    term: string,
    limit: number,
    includeItemTypes: any
  ): Promise<any[]> => {
    // Only catalogs whose type could answer: asking a movie-only catalog for
    // Series spends a request on a result that would be filtered away.
    const wanted = includeItemTypes
      ? new Set(String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean))
      : null;
    const catalogs = getSearchableCatalogs(await getCatalogs(userUUID, config)).filter(
      (catalog: any) => {
        if (!wanted || !wanted.size) return true;
        const kind = collectionTypeFor(catalog.type);
        if (kind === 'movies') return wanted.has('Movie');
        if (kind === 'tvshows') return wanted.has('Series');
        return true;
      }
    );

    // One page per catalog; a second page of an AI or MAL search is another full query.
    const pages = await Promise.all(
      catalogs.map((catalog: any) =>
        fetchCatalogPage(userUUID, catalog.type, catalog.id, { search: term, light: '1' }, profileTags(config))
          .then((items) => ({ catalog, items: (items ?? []).slice(0, limit) }))
          .catch(() => ({ catalog, items: [] as any[] }))
      )
    );

    const seen = new Set<string>();
    const items: any[] = [];
    const depth = Math.max(0, ...pages.map((p) => p.items.length));
    for (let rank = 0; rank < depth; rank++) {
      for (const page of pages) {
        const meta = page.items[rank];
        if (!meta?.id) continue;
        if (seen.has(String(meta.id))) continue;
        // An untyped catalog such as AI search would give the same film a
        // second id, and a client merging two calls then shows it twice.
        const kind = collectionTypeFor(page.catalog.type) ? page.catalog.type : meta.type === 'movie' ? 'movie' : 'series';
        const item = metaToBaseItem(meta, kind, serverId, null);
        // The same title reaches us from more than one catalog under different
        // ids, so identity alone cannot spot the repeat. Only the leading year
        // is compared: one catalog says '2023-' where another says '2023-2024'.
        const year = String(meta.year ?? meta.releaseInfo ?? '').slice(0, 4);
        const title = `${String(meta.name || '').toLowerCase()}|${year}|${item.Type}`;
        if (meta.name && seen.has(title)) continue;
        seen.add(String(meta.id));
        if (meta.name) seen.add(title);
        items.push(item);
      }
    }

    return filterByIncludeTypes(items, includeItemTypes ? String(includeItemTypes) : undefined);
  };

  // A client's search asks for people alongside titles; the best match by name is the one shown.
  router.get('/Persons', async (req: any, res: any) => {
    const term = String(req.query.SearchTerm ?? req.query.searchTerm ?? '').trim();
    const config = await loadConfig(req);
    if (!term || !config) {
      res.json(itemList([], 0, 0));
      return;
    }
    const people = await peopleMatching(config, serverIdFor(req.params.userUUID), term);
    res.json(itemList(people, people.length, 0));
  });

  // Unlike the search, a provider failure here is not reported as an unknown person.
  router.get('/Persons/:name', async (req: any, res: any) => {
    const config = await loadConfig(req);
    if (!config) {
      res.status(404).json({ Message: 'Person not found' });
      return;
    }
    const looked = await lookupByName(String(req.params.name), (name) => personByName(config, name));
    if (looked.status === 503) {
      logger.debug(`Person lookup failed for "${req.params.name}": ${(looked.error as any)?.message || looked.error}`);
      res.status(503).json({ Message: 'Service Unavailable' });
      return;
    }
    if (looked.status === 404) {
      res.status(404).json({ Message: 'Person not found' });
      return;
    }
    const person = looked.found;
    const id = encodeJellyfinId({ k: 'person', n: person.name, s: person.source, x: person.id });
    res.json(personItem(id, serverIdFor(req.params.userUUID), person.name, person));
  });

  const toHint = (item: any) => ({
    ItemId: item.Id,
    Id: item.Id,
    Name: item.Name,
    Type: item.Type,
    MediaType: item.MediaType ?? 'Video',
    ProductionYear: item.ProductionYear,
    PrimaryImageTag: item.ImageTags?.Primary,
    BackdropImageTag: item.BackdropImageTags?.[0],
    BackdropImageItemId: item.Id,
    PrimaryImageAspectRatio: item.PrimaryImageAspectRatio,
    RunTimeTicks: item.RunTimeTicks,
    Artists: [],
  });

  // LumiereDB's typeahead, for a search bar asking on each key press. Nothing else is
  // fast enough to answer it, so without it there are no hints. It carries no age
  // ratings, so a capped profile gets none either.
  const suggestHints = async (config: any, serverId: string, term: string, limit: number, includeItemTypes: any): Promise<any[]> => {
    const { lumiereApiBase } = require('../../utils/lumiereLists');
    const { fetchLumiereSuggest } = require('../../utils/lumiereSearch');
    const { getSetting } = require('../settingsService');
    const base = lumiereApiBase();
    if (!base || hasAgeRatingCap(config)) return [];

    const wanted = includeItemTypes
      ? new Set(String(includeItemTypes).split(',').map((t) => t.trim()).filter(Boolean))
      : null;
    const movies = !wanted || !wanted.size || wanted.has('Movie');
    const shows = !wanted || !wanted.size || wanted.has('Series');
    if (!movies && !shows) return [];

    const timeoutMs = parseInt(getSetting('LUMIERE_SUGGEST_TIMEOUT_MS'), 10) || 1500;
    const found = await fetchLumiereSuggest(base, movies && shows ? null : movies ? 'movie' : 'series', term, limit, !!config.includeAdult, timeoutMs);
    // Metahub's poster, kept by its tag alone so it never replaces the title's own art.
    return (found ?? []).map((title: any) => {
      const item = metaToBaseItem({ id: title.imdbId, type: title.kind, name: title.title, releaseInfo: title.year ? String(title.year) : undefined }, title.kind, serverId, null);
      const poster = `https://images.metahub.space/poster/medium/${title.imdbId}/img`;
      void rememberListedArt(serverId, String(item.Id), poster);
      item.ImageTags = { ...item.ImageTags, Primary: imageTag(poster) };
      return item;
    });
  };

  router.get('/Search/Hints', async (req: any, res: any) => {
    const term = String(req.query.SearchTerm ?? req.query.searchTerm ?? '').trim();
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 20)), 50);
    const includeItemTypes = req.query.IncludeItemTypes ?? req.query.includeItemTypes;

    const config = term ? await loadConfig(req) : null;
    if (!config) {
      res.json({ SearchHints: [], TotalRecordCount: 0 });
      return;
    }

    const items = await suggestHints(config, serverIdFor(req.params.userUUID), term, limit, includeItemTypes).catch((error: any) => {
      logger.debug(`Search suggestions unavailable: ${error.message}`);
      return [];
    });
    res.json({ SearchHints: items.map(toHint), TotalRecordCount: items.length });
  });

  router.get('/Genres', async (req: any, res: any) => {
    const groups = await liveGroups(req, liveTv);
    if (groups) {
      res.json(groups);
      return;
    }
    const parentId = req.query.ParentId ?? req.query.parentId;
    const { catalog, genres } = await genreOptionsFor(req, parentId);
    if (!catalog) {
      res.json(itemList([], 0, 0));
      return;
    }

    const serverId = serverIdFor(req.params.userUUID);
    const items = genres.map((genre: string) => ({
      Name: genre,
      Id: encodeJellyfinId({ k: 'genre', t: catalog.type, c: catalog.id, g: genre }),
      ServerId: serverId,
      Type: 'Genre',
      IsFolder: false,
      ImageTags: {},
      BackdropImageTags: [],
      ImageBlurHashes: {},
    }));
    res.json(itemList(items, items.length, 0));
  });

  /**
   * A genre is looked up by name across every browsable catalog, since the
   * client asking has only the name. An unmatched name still answers with a
   * genre rather than a 404, so a stale link renders instead of erroring.
   */
  router.get('/Genres/:name', async (req: any, res: any) => {
    const name = decodeURIComponent(String(req.params.name));
    const serverId = serverIdFor(req.params.userUUID);
    const config = await loadConfig(req);

    let match: { catalog: any; genre: string } | null = null;
    if (config) {
      const catalogs = (await getCatalogs(req.params.userUUID, config)).filter(isBrowsable);
      for (const catalog of catalogs) {
        const extra = (catalog.extra ?? []).find((e: any) => e?.name === 'genre');
        const options: any[] = Array.isArray(extra?.options) ? extra.options : [];
        const found = options.find(
          (g: any) => typeof g === 'string' && g.toLowerCase() === name.toLowerCase()
        );
        if (found) {
          match = { catalog, genre: found };
          break;
        }
      }
    }

    const id = encodeJellyfinId({
      k: 'genre',
      t: match ? match.catalog.type : 'movie',
      c: match ? match.catalog.id : '',
      g: match ? match.genre : name,
    });
    res.json(namedItem('Genre', match ? match.genre : name, id, serverId));
  });

  router.get('/Studios/:name', (req: any, res: any) => {
    const name = String(req.params.name);
    res.json(namedItem('Studio', name, encodeJellyfinId({ k: 'studio', n: name }), serverIdFor(req.params.userUUID)));
  });

  router.get('/Years/:year', (req: any, res: any) => {
    const year = parseYear(String(req.params.year), new Date());
    if (year === null) {
      res.status(404).json({ Message: 'Year not found' });
      return;
    }
    res.json(namedItem('Year', String(year), yearItemId(year), serverIdFor(req.params.userUUID), { ProductionYear: year }));
  });

  const genrePairs = async (req: any): Promise<{ genres: string[]; pairs: any[] }> => {
    const parentId = req.query.ParentId ?? req.query.parentId;
    const { catalog, genres } = await genreOptionsFor(req, parentId);
    const serverId = serverIdFor(req.params.userUUID);
    const pairs = catalog
      ? genres.map((genre: string) => ({
          Name: genre,
          Id: encodeJellyfinId({ k: 'genre', t: catalog.type, c: catalog.id, g: genre }),
          ServerId: serverId,
        }))
      : [];
    return { genres, pairs };
  };

  // Jellyfin lists the ratings, years and studios in view; reading a whole catalog for a menu would cost too much, so its
  // first page stands in. It is also the page every filtered walk starts on, so a value offered here is one it will find.
  // A client asks for the filters, years and studios together, so one read answers them all for a minute.
  const facetReads = new LRUCache<string, Promise<ReturnType<typeof facetsOf>>>({ max: 2000, ttl: 60_000 });
  const facetsInView = async (req: any): Promise<ReturnType<typeof facetsOf>> => {
    const parentId = req.query.ParentId ?? req.query.parentId;
    const config = parentId ? await loadConfig(req) : null;
    if (!config) return facetsOf([]);
    // Keyed on everything the catalog read itself is scoped by, so one viewer's facets never answer another's.
    const { viewerAccountOwner, viewerOwnsWatchlist, viewerProfile, viewerReadsExtensions } = require('./viewer');
    const key = [req.params.userUUID, config.jellyfinProfileId ?? '', viewerProfile(), viewerAccountOwner(), viewerOwnsWatchlist(), viewerReadsExtensions(), parentId].join('|');
    const held = facetReads.get(key);
    if (held) return held;
    const read = readFacets(req.params.userUUID, config, String(parentId));
    facetReads.set(key, read);
    read.catch(() => {
      if (facetReads.get(key) === read) facetReads.delete(key);
    });
    return read;
  };

  const readFacets = async (userUUID: string, config: any, parentId: string): Promise<ReturnType<typeof facetsOf>> => {
    const none = facetsOf([]);
    const descriptor = await decodeJellyfinId(parentId);
    if (descriptor?.k === 'boxset') {
      const collection = collectionById(config, descriptor.c);
      const folder = collection ? folderById(collection, descriptor.f) : null;
      if (!collection || !folder) return none;
      const page = await boxSetMembers(userUUID, config, serverIdFor(userUUID), collection, folder, 0, 100);
      return facetsOf(page.items.map((item: any) => ({
        rating: item.OfficialRating ?? null,
        year: item.ProductionYear ?? null,
        studios: (Array.isArray(item.Studios) ? item.Studios : []).map((studio: any) => ({ k: 'studio' as const, n: String(studio?.Name ?? '') })).filter((studio: any) => studio.n),
        tags: Array.isArray(item.Tags) ? item.Tags : [],
      })));
    }
    if (descriptor?.k !== 'view') return none;
    const catalog = await findCatalogByViewId(userUUID, config, descriptor.t, descriptor.c);
    if (!catalog) return none;
    // The page the browse itself opens on, with the genre it reads a catalog under.
    const tags = profileTags(config);
    const extras: Record<string, string> = {};
    if (await needsDefaultGenre(userUUID, catalog, tags)) {
      const genreExtra = (catalog.extra ?? []).find((e: any) => e?.name === 'genre' && e?.default);
      if (genreExtra) extras.genre = String(genreExtra.default);
    }
    if (!extras.genre && requiresGenre(catalog)) return none;
    const metas = (await fetchCatalogPage(userUUID, catalog.type, catalog.id, extras, tags)) ?? [];
    return facetsOf(metas.map((meta: any) => ({ rating: officialRatingOf(meta), year: productionYear(meta), studios: studioDescriptorsOf(meta), tags: Array.isArray(meta.keywords) ? meta.keywords : [] })));
  };

  router.get('/Items/Filters', async (req: any, res: any) => {
    const [{ genres, pairs }, facets] = await Promise.all([genrePairs(req), facetsInView(req).catch(() => facetsOf([]))]);
    res.json({ Genres: genres, Tags: facets.tags, OfficialRatings: facets.ratings, Years: facets.years, GenreItems: pairs });
  });

  const pagedList = (req: any, res: any, items: any[]) => {
    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.max(1, qInt(req, 'Limit', items.length || 1));
    res.json(itemList(items.slice(startIndex, startIndex + limit), items.length, startIndex));
  };

  router.get('/Years', async (req: any, res: any) => {
    const { years } = await facetsInView(req).catch(() => facetsOf([]));
    pagedList(req, res, yearItems(years, serverIdFor(req.params.userUUID), req.query.SortOrder ?? req.query.sortOrder));
  });

  router.get('/Studios', async (req: any, res: any) => {
    const { studios } = await facetsInView(req).catch(() => facetsOf([]));
    const serverId = serverIdFor(req.params.userUUID);
    pagedList(req, res, studios.map((studio) => namedItem('Studio', studio.n, encodeJellyfinId(studio), serverId)));
  });

  // Unlike the legacy route, genres here are { Name, Id } pairs.
  router.get('/Items/Filters2', async (req: any, res: any) => {
    const [{ pairs }, facets] = await Promise.all([genrePairs(req), facetsInView(req).catch(() => facetsOf([]))]);
    res.json({
      Genres: pairs.map(({ Name, Id }: any) => ({ Name, Id })),
      Tags: facets.tags,
      AudioLanguages: [],
      SubtitleLanguages: [],
    });
  });

  /**
   * Images are remembered as items are built, which a client outlives: it holds
   * ids across a restart and asks for their art before anything has rebuilt
   * them. Resolving from the id keeps posters working instead of every one
   * turning into a 404 until the list happens to be walked again.
   */
  const imagesFor = async (req: any, itemId: string): Promise<any | undefined> => {
    const userUUID = req.params.userUUID;
    const scope = serverIdFor(userUUID);
    const config = (await loadConfig(req).catch(() => null)) ?? {};

    const known = await recallImages(scope, itemId);
    if (hasArt(known)) return known;

    const descriptor = await decodeJellyfinId(itemId);
    if (!descriptor) return undefined;
    if (descriptor.k === 'playlist') return playlistImages(req, playlistDeps, descriptor);
    if (descriptor.k === 'channel') {
      if (!req.jellyfin?.authenticated) return undefined;
      const live = await liveTvReady(liveTvGate, await loadConfig(req));
      const placement = live ? await placementFor(liveTvGate.addon, live.base, live.reach, { type: descriptor.t, id: descriptor.i }) : null;
      if (!placement || placement === GONE) return undefined;
      const primary = placement.meta.logo ?? placement.meta.poster;
      return primary ? { primary } : undefined;
    }
    if (descriptor.k === 'movie' || descriptor.k === 'series' || descriptor.k === 'season') {
      const stremioType = descriptor.k === 'movie' ? 'movie' : 'series';
      const meta = await fetchMeta(userUUID, stremioType, descriptor.i);
      if (!meta) return undefined;
      metaToBaseItem(meta, descriptor.t, scope, null);
      return (await recallImages(scope, itemId)) ?? {
        primary: meta.poster || undefined,
        backdrop: meta.background || undefined,
        logo: meta.logo || undefined,
        thumb: meta.landscapePoster || undefined,
      };
    }

    if (descriptor.k === 'episode') {
      const meta = await fetchMeta(userUUID, 'series', descriptor.i);
      if (!meta) return undefined;
      const video = await videoForEpisode(meta, descriptor, config);
      const built = video ? buildEpisode(meta, video, descriptor.t, encodeSeriesId(descriptor), scope) : null;
      return (await recallImages(scope, itemId))
        ?? (built?.Id && built.Id !== itemId ? await recallImages(scope, String(built.Id)) : undefined)
        ?? { primary: meta.poster || undefined };
    }

    if (descriptor.k === 'collection' || descriptor.k === 'boxset') {
      const config = await loadConfig(req);
      const collection = config ? collectionById(config, descriptor.c) : null;
      if (!collection) return undefined;
      if (descriptor.k === 'collection') collectionView(scope, collection, null);
      else await boxSetsDeep(userUUID, config, scope, collection);
      return recallImages(scope, itemId);
    }

    return undefined;
  };

  // Walked for a breadcrumb when a client opens an item. A season names its
  // series, an episode both, and anything else has no parent worth naming.
  router.get('/Items/:itemId/Ancestors', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const descriptor = await decodeJellyfinId(String(req.params.itemId));
    if (!descriptor || (descriptor.k !== 'episode' && descriptor.k !== 'season')) {
      res.json([]);
      return;
    }

    const found = descriptor.k === 'episode'
      ? await seriesForEpisode(userUUID, await loadConfig(req), descriptor)
      : await fetchMeta(userUUID, 'series', descriptor.i).then((meta: any) => (meta ? { meta, seriesId: encodeSeriesId(descriptor) } : null));
    if (!found) {
      res.json([]);
      return;
    }
    const meta = found.meta;

    const serverId = serverIdFor(userUUID);
    const series = metaToBaseItem(meta, descriptor.t, serverId, null);
    const chain: any[] = [];

    if (descriptor.k === 'episode') {
      const video = await videoForEpisode(meta, descriptor, (await loadConfig(req).catch(() => null)) ?? {});
      const number = (Number.isInteger(video?.season) ? video.season : null) ?? descriptor.s;
      const season = number === null || number === undefined
        ? null
        : buildSeasons(meta, descriptor.t, series.Id, serverId).find((entry: any) => entry.IndexNumber === number);
      if (season) chain.push(season);
    }

    chain.push(series);
    res.json(chain);
  });

  router.get('/Items/:itemId/Images', async (req: any, res: any) => {
    const itemId = String(req.params.itemId);
    const images = await imagesFor(req, itemId);
    if (images) {
      res.json(imageInfos(images));
      return;
    }
    if (await decodeJellyfinId(itemId)) {
      res.json([]);
      return;
    }
    res.status(404).json({ Message: 'Item not found' });
  });

  router.get(['/Items/:itemId/Images/:imageType', '/Items/:itemId/Images/:imageType/:index'], async (req: any, res: any) => {
    const requested = String(req.params.imageType).toLowerCase();
    const tag = String(req.query.tag ?? req.query.Tag ?? '');
    const images = await imagesFor(req, String(req.params.itemId));
    const wide = requested === 'primary' && isWideTag(tag);
    const kind = wide ? (images?.thumb ? 'thumb' : 'backdrop') : requested;
    let url =
      kind === 'primary' ? images?.primary
      : kind === 'backdrop' ? images?.backdrop
      : kind === 'logo' ? images?.logo
      : kind === 'thumb' ? images?.thumb
      : undefined;
    const named = tag ? artTag(tag) : '';
    if (named && (!url || imageTag(url) !== named) && followsTag(images, named)) {
      url = (await recallArt(named)) ?? url;
    }

    if (!url) {
      res.status(404).end();
      return;
    }
    const descriptor = await decodeLiveId(String(req.params.itemId));
    const collectionArt = descriptor?.k === 'collection' || descriptor?.k === 'boxset';
    const liveKind = kind === 'primary' ? livePrimaryKind(descriptor) : undefined;
    const widePrimary = collectionArt || descriptor?.k === 'episode' || (Boolean(images?.thumb) && images?.primary === images?.thumb);
    const maxWidth = requestedWidth(req, liveKind ?? (kind === 'primary' && widePrimary ? 'wide' : kind));
    url = sourceSized(url, liveKind ?? kind, maxWidth, clientListed(req, 'JELLYFIN_RASTER_LOGO_CLIENTS'));

    const relaying = relaysImages(req);
    // Live TV art goes to the client directly: logo hosts often refuse server addresses.
    const liveArt = descriptor?.k === 'channel' || descriptor?.k === 'program';
    const cached = liveArt ? null : throughPosterCache(url, collectionArt ? 'collection' : liveKind ?? (descriptor?.k === 'episode' && kind === 'primary' ? 'thumb' : kind));
    if (cached) {
      const local = builtinPosterCachePath(cached);
      if (local) {
        const step = hasRenditions(url) ? null : widthStep(maxWidth);
        const unstored = step ? unstoredSource(local) : null;
        if (unstored) {
          await sizedArtwork(req, res, unstored.url, step!, relaying, unstored.allowPrivateHost);
          return;
        }
        await serveFromPosterCache(req, res, local, cached, step);
        return;
      }
      if (relaying) {
        await relayImage(req, res, cached);
        return;
      }
      res.set('Cache-Control', 'public, max-age=86400');
      res.redirect(302, cached);
      return;
    }
    // An episode still is 16:9; shaping it to 2:3 blurs and enlarges it for
    // nothing. Only the sources that publish landscape posters are reshaped.
    const poster = kind === 'primary' && !collectionArt && !liveKind && descriptor?.k !== 'episode';
    if (poster && shapesPoster(url)) {
      await shapedPoster(req, res, url, maxWidth, relaying);
      return;
    }
    if (relaying) {
      await relayImage(req, res, url);
      return;
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.redirect(302, url);
  });

  // Width per unit of height by kind; 'wide' is a primary that may be landscape. Logos vary too much to guess.
  const ART_ASPECT: Record<string, number> = { primary: 2 / 3, backdrop: 16 / 9, thumb: 16 / 9, wide: 16 / 9 };

  /** The width a client asked for, or one worked out from the height when it sized by height alone. */
  const requestedWidth = (req: any, shape: string): number => {
    const width = qInt(req, 'MaxWidth', 0) || qInt(req, 'FillWidth', 0) || qInt(req, 'Width', 0);
    const aspect = ART_ASPECT[shape];
    if (width > 0 || !aspect) return width;
    const height = qInt(req, 'MaxHeight', 0) || qInt(req, 'FillHeight', 0) || qInt(req, 'Height', 0);
    return height > 0 ? Math.ceil(height * aspect) : width;
  };

  const TMDB_ORIGINAL = 'https://image.tmdb.org/t/p/original/';
  const TMDB_WIDTHS: Record<string, number[]> = {
    logo: [92, 154, 185, 300, 500],
    poster: [92, 154, 185, 342, 500, 780],
    backdrop: [300, 780, 1280],
  };
  const TMDB_BESTV2_POSTER = 'https://image.tmdb.org/t/p/w600_and_h900_bestv2/';
  const TMDB_BESTV2_WIDTHS = [94, 130, 188, 220, 300, 440];
  const TVDB = 'https://artworks.thetvdb.com/banners/';
  const TVDB_THUMBS: [RegExp, number][] = [
    [/\/posters\//, 340],
    [/\/(fanart|backgrounds)\//, 640],
  ];
  const METAHUB = /^https:\/\/images\.metahub\.space\/(poster|background)\/(small|medium|large)\//;
  const METAHUB_WIDTHS: Record<string, Record<string, number>> = {
    poster: { small: 300, medium: 500, large: 780 },
    background: { small: 480, medium: 1920, large: 1920 },
  };

  const FANART = 'https://assets.fanart.tv/fanart/';
  const FANART_PREVIEW = 'https://assets.fanart.tv/preview/';
  const FANART_PREVIEW_WIDTH = 200;

  /** Hosts whose smaller copy is picked to fit the width asked for, so a resize would gain nothing. */
  const hasRenditions = (url: string): boolean =>
    url.startsWith('https://image.tmdb.org/t/p/') || METAHUB.test(url) || url.startsWith(FANART_PREVIEW);

  const TMDB_SVG = /(image\.tmdb\.org\/t\/p\/[^/]+\/[^/?#]+)\.svg(?=$|[?#])/i;

  /** The source's own smallest rendition at least as wide as asked, never larger than the link names. */
  const sourceSized = (url: string, kind: string, maxWidth: number, raster = false): string => {
    if (raster) url = url.replace(TMDB_SVG, '$1.png');
    if (url.includes(TMDB_ORIGINAL)) {
      const bucket = kind === 'logo' ? 'logo' : kind === 'backdrop' || kind === 'thumb' ? 'backdrop' : 'poster';
      const widths = TMDB_WIDTHS[bucket];
      if (!(maxWidth > 0)) {
        const preferred = kind === 'thumb' ? tmdbLandscapeSize() : bucket === 'backdrop' ? tmdbBackdropSize() : bucket === 'logo' ? tmdbLogoSize() : tmdbPosterSize();
        if (preferred === 'original') return url;
      }
      const wanted = maxWidth > 0 ? maxWidth : bucket === 'backdrop' ? 1280 : bucket === 'logo' ? 500 : 780;
      const width = widths.find((w) => w >= wanted);
      return width ? url.replace(TMDB_ORIGINAL, `https://image.tmdb.org/t/p/w${width}/`) : url;
    }
    if (!(maxWidth > 0)) return url;
    if (url.startsWith(TMDB_BESTV2_POSTER)) {
      const width = TMDB_BESTV2_WIDTHS.find((w) => w >= maxWidth);
      return width ? url.replace(TMDB_BESTV2_POSTER, `https://image.tmdb.org/t/p/w${width}_and_h${width * 1.5}_bestv2/`) : url;
    }
    if (url.startsWith(TVDB) && !/_t\.\w+$/.test(url)) {
      const thumb = TVDB_THUMBS.find(([path]) => path.test(url));
      return thumb && maxWidth <= thumb[1] ? url.replace(/(\.\w+)$/, '_t$1') : url;
    }
    if (url.startsWith(FANART) && kind !== 'logo' && maxWidth <= FANART_PREVIEW_WIDTH) return url.replace(FANART, FANART_PREVIEW);
    const metahub = METAHUB.exec(url);
    if (metahub) {
      const [prefix, kindName, size] = metahub;
      const widths = METAHUB_WIDTHS[kindName];
      const pick = Object.keys(widths).find((name) => widths[name] >= maxWidth);
      return pick && widths[pick] < widths[size] ? url.replace(prefix, prefix.replace(`/${size}/`, `/${pick}/`)) : url;
    }
    return url;
  };

  // With shaping turned off nothing needs reshaping, so a poster is free to redirect.
  const shapesPoster = (url: string): boolean => {
    const shape = require('../posterCache/shape');
    return shape.shapesPosters() && shape.shapesPosterFrom(url);
  };

  const builtinPosterCachePath = (url: string): string | null => {
    const posterCache = require('../posterCache/config');
    if (!posterCache.isBuiltinPosterCacheEnabled?.()) return null;
    const origin: string = posterCache.getSelfOrigin?.() || '';
    const route: string = posterCache.POSTER_CACHE_ROUTE;
    if (!origin || !url.startsWith(`${origin}${route}/`)) return null;
    return url.slice(origin.length);
  };

  const serveFromPosterCache = (req: any, res: any, path: string, fallback: string, width: number | null = null): Promise<void> =>
    new Promise((resolve) => {
      const inner = Object.create(req, {
        url: { value: path, writable: true },
        originalUrl: { value: path, writable: true },
        baseUrl: { value: '', writable: true },
        method: { value: 'GET' },
        ...(width ? { [SIZED_WIDTH]: { value: width } } : {}),
      });
      res.once('finish', resolve);
      res.once('close', resolve);
      // Node checks res.req against the request it queued once the response finishes.
      res.once('prefinish', () => { res.req = req; });
      req.app.handle(inner, res, () => {
        if (!res.headersSent) res.redirect(302, fallback);
        resolve();
      });
    });

  const relaysImages = (req: any): boolean => {
    const { getSetting } = require('../settingsService');
    const mode = String(getSetting('JELLYFIN_IMAGE_DELIVERY') || 'auto').trim().toLowerCase();
    if (mode === 'relay') return true;
    if (mode === 'redirect') return false;
    return clientListed(req, 'JELLYFIN_IMAGE_RELAY_CLIENTS');
  };

  const imageSetting = (key: string, fallback: number, min: number): number => {
    const value = Number(require('../settingsService').getSetting(key));
    return Number.isFinite(value) && value >= min ? Math.floor(value) : fallback;
  };

  let liveRelays = 0;

  const revalidates = (header: unknown, etag: string): boolean =>
    String(header ?? '').split(',').map((tag) => tag.trim().replace(/^W\//, '')).some((tag) => tag === etag || tag === '*');

  const relayImage = async (req: any, res: any, url: string, allowPrivateHost = false): Promise<void> => {
    const send = (image: Artwork) => {
      const etag = image.etag ?? `"${imageTag(url)}"`;
      res.set('ETag', etag);
      res.set('Cache-Control', 'public, max-age=86400');
      if (revalidates(req.get('if-none-match'), etag)) {
        res.status(304).end();
        return;
      }
      if (req.method !== 'HEAD') return sendArtwork(res, image);
      res.set('Content-Type', image.contentType);
      res.set('Content-Security-Policy', IMAGE_CSP);
      res.set('Content-Length', String(image.body.length));
      res.end();
    };
    const key = `${url}|relay`;
    const held = heldArtwork(key);
    if (held) {
      send(held);
      return;
    }
    if (liveRelays >= imageSetting('JELLYFIN_IMAGE_RELAY_CONCURRENCY', 32, 1)) {
      res.redirect(302, url);
      return;
    }
    liveRelays++;
    try {
      send(await cachedArtwork(key, async () => {
        const image = await sourceImage(url, AbortSignal.timeout(imageSetting('JELLYFIN_IMAGE_RELAY_TIMEOUT_MS', 15000, 1000)), allowPrivateHost);
        return { ...image, etag: `"${createHash('sha1').update(image.body).digest('hex').slice(0, 20)}"` };
      }));
    } catch (error: any) {
      logger.debug(`Image relay failed for ${url}: ${error?.message || error}`);
      if (!res.headersSent) res.redirect(302, url);
    } finally {
      liveRelays--;
    }
  };

  const sourceImage = async (url: string, signal?: AbortSignal, allowPrivateHost = false): Promise<{ body: Buffer; contentType: string }> => {
    const { openImageStream } = require('../posterCache/upstream');
    const { getMaxObjectBytes } = require('../posterCache/config');
    const upstream = await openImageStream(url, { ...(signal ? { signal } : {}), allowPrivateHost });
    if (upstream.notModified) throw new Error('not modified');
    const limit = getMaxObjectBytes();
    if (Number(upstream.response.headers?.['content-length'] || 0) > limit) {
      upstream.response.data.destroy();
      throw new Error(`larger than ${limit} bytes`);
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of upstream.response.data) {
      bytes += chunk.length;
      if (bytes > limit) {
        upstream.response.data.destroy();
        throw new Error(`larger than ${limit} bytes`);
      }
      chunks.push(Buffer.from(chunk));
    }
    return { body: Buffer.concat(chunks), contentType: upstream.contentType };
  };

  const sendArtwork = (res: any, image: { body: Buffer; contentType: string }, lasting = true): void => {
    res.set('Content-Type', image.contentType);
    res.set('Content-Security-Policy', IMAGE_CSP);
    res.set('Cache-Control', lasting ? 'public, max-age=86400' : 'no-store');
    res.end(image.body);
  };

  const shapedPoster = async (req: any, res: any, url: string, maxWidth: number, relaying: boolean): Promise<void> => {
    let source: { body: Buffer; contentType: string } | undefined;
    try {
      const image = await cachedArtwork(`${url}|${widthStep(maxWidth) ?? 0}|shaped`, async () => {
        if (imageQueueFull()) throw new ImageQueueFull();
        const { shapePoster } = require('../posterCache/shape');
        source = await sourceImage(url);
        const { body, contentType } = source;
        return inImageSlot(async () => {
          const shaped = await shapePoster(body, contentType);
          const step = widthStep(maxWidth);
          return step ? shrinkToWidth(shaped.body, shaped.contentType, step) : shaped;
        }, body.length);
      });
      sendArtwork(res, image);
    } catch (error: any) {
      if (error instanceof ImageQueueFull) {
        if (source) sendArtwork(res, source, false);
        else if (relaying) await relayImage(req, res, url);
        else res.redirect(302, url);
        return;
      }
      logger.debug(`Image stream failed for ${url}: ${error?.message || error}`);
      res.status(404).end();
    }
  };

  const unstoredSource = (path: string): { url: string; allowPrivateHost: boolean } | null => {
    const posterCache = require('../posterCache/config');
    const match = /^\/([a-z]+)\/(?:s\.([A-Za-z0-9_-]{22})\/)?(https?:\/\/.+)$/i.exec(path.slice(posterCache.POSTER_CACHE_ROUTE.length));
    if (!match || !posterCache.isValidImageClass(match[1]) || posterCache.isClassEnabled(match[1])) return null;
    return { url: match[3], allowPrivateHost: require('../posterCache/proxyArt').cachedUrlVouched(match[3], match[2]) };
  };

  const sizedArtwork = async (req: any, res: any, url: string, step: number, relaying: boolean, allowPrivateHost = false): Promise<void> => {
    let source: { body: Buffer; contentType: string } | undefined;
    try {
      const image = await cachedArtwork(`${url}|${step}|sized`, async () => {
        if (imageQueueFull()) throw new ImageQueueFull();
        source = await sourceImage(url, undefined, allowPrivateHost);
        const { body, contentType } = source;
        return inImageSlot(() => shrinkToWidth(body, contentType, step), body.length);
      });
      sendArtwork(res, image);
    } catch (error: any) {
      if (!(error instanceof ImageQueueFull)) logger.debug(`Image resize failed for ${url}: ${error?.message || error}`);
      if (error instanceof ImageQueueFull && source) sendArtwork(res, source, false);
      else if (relaying) await relayImage(req, res, url, allowPrivateHost);
      else res.redirect(302, url);
    }
  };

  // A script fetching art needs a same-origin answer with CORS headers, which a
  // redirect straight to a CDN does not give it.
  const throughPosterCache = (url: string, kind: string): string | null => {
    const posterCache = require('../posterCache/config');
    if (!/^https?:\/\//i.test(url)) return url;
    const prefix: string = posterCache.getPosterProxyPrefix?.() || '';
    const selfOrigin: string = posterCache.getSelfOrigin?.() || '';
    if ((prefix && url.startsWith(prefix)) || (selfOrigin && url.startsWith(selfOrigin))) return url;
    if (!prefix) return null;
    const imageClass = kind === 'collection' ? 'collection' : kind === 'backdrop' ? 'background' : kind === 'logo' ? 'logo' : kind === 'thumb' ? 'landscape' : 'poster';
    return posterCache.buildCachedUrl(prefix, imageClass, url);
  };

  // A bare array, not a list. Some clients build their whole view from this and
  // never call /Items, so an empty answer reads as a server with no content.
  router.get(['/Items/Latest', '/Users/:userId/Items/Latest'], async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const parentId = req.query.ParentId ?? req.query.parentId;
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 20)), 100);
    const includeItemTypes = req.query.IncludeItemTypes ?? req.query.includeItemTypes;

    if (!parentId) {
      res.json([]);
      return;
    }

    const config = await loadConfig(req);
    if (!config || config.jellyfinLatestRows === false) {
      res.json([]);
      return;
    }

    const descriptor = await decodeJellyfinId(String(parentId));
    if (descriptor?.k === 'collection') {
      const collection = collectionById(config, descriptor.c);
      const sets = collection ? await boxSetsFor(userUUID, config, serverIdFor(userUUID), collection) : [];
      res.json(sets.slice(0, limit));
      return;
    }
    if (!descriptor || descriptor.k !== 'view') {
      res.json([]);
      return;
    }

    const catalog = await findCatalogByViewId(userUUID, config, descriptor.t, descriptor.c);
    if (!catalog || requiresGenre(catalog)) {
      res.json([]);
      return;
    }

    const serverId = serverIdFor(userUUID);
    const played = await playedPick(req, userUUID, config, catalog.type, serverId, String(parentId));
    const window = await fetchWindow(userUUID, catalog, 0, limit, {}, undefined, profileTags(config), played.key, played.pick);
    const items = servedOrder(window.items, window)
      .filter((meta: any) => meta && meta.id)
      .map((meta: any) => metaToBaseItem(meta, catalog.type, serverId, String(parentId)));
    if (isLandscapeCatalog(config, catalog)) showLandscape(items);

    const latest = filterByIncludeTypes(items, includeItemTypes ? String(includeItemTypes) : undefined).slice(0, limit);
    await applyWatchedState(latest, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
    res.json(latest);
  });

  const warmSeriesMetas = (req: any, userUUID: string, items: any[]): void => {
    if (!/odin|fusion/i.test(clientInfo(req).client)) return;
    const seen = new Set<string>();
    const targets: Array<{ type: 'movie' | 'series'; id: string }> = [];
    for (const item of items) {
      const id = String(item?.SeriesId || item?.Id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      targets.push({ type: item?.Type === 'Movie' ? 'movie' : 'series', id });
    }
    void mapWithConcurrency(targets, shelfConcurrency(), async ({ type, id }) => {
      const descriptor = await decodeJellyfinId(id);
      if (descriptor && (descriptor.k === 'movie' || descriptor.k === 'series')) await fetchMeta(userUUID, type, descriptor.i).catch(() => undefined);
    }).catch(() => undefined);
  };

  async function resumeHandler(req: any, res: any): Promise<void> {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    if (!config) {
      res.json(itemList([], 0, 0));
      return;
    }

    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 20)), 100);
    const mediaTypes = String(req.query.MediaTypes ?? req.query.mediaTypes ?? '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    if (mediaTypes.length && !mediaTypes.includes('video')) {
      res.json(itemList([], 0, startIndex));
      return;
    }
    const watched = await watchedSnapshot(userUUID, config);
    const animeOnly = keepsAnimeOnly(config);
    // A resumed play is a film or an episode; a show stands for its episodes.
    const typesOf = (raw: unknown): Set<string> | null => {
      const named = String(raw ?? '').split(',').map((t) => t.trim()).filter(Boolean);
      return named.length ? new Set(named.map((t) => (t === 'Series' ? 'Episode' : t))) : null;
    };
    const included = typesOf(req.query.IncludeItemTypes ?? req.query.includeItemTypes);
    const leftOut = typesOf(req.query.ExcludeItemTypes ?? req.query.excludeItemTypes);
    const rows = (await resumeSnapshot(userUUID, config))
      .filter((row) => row.kind === 'movie' || !watched.dropped.has(row.metaId))
      .filter((row) => !animeOnly || isAnimeTitle(row.metaId, row.kind === 'movie' ? 'movie' : 'series'))
      .filter((row) => {
        const type = row.kind === 'movie' ? 'Movie' : 'Episode';
        return (!included || included.has(type)) && !leftOut?.has(type);
      });
    if (!rows.length) {
      res.json(itemList([], 0, startIndex));
      return;
    }

    const serverId = serverIdFor(userUUID);
    const window = rows.slice(startIndex, startIndex + limit);
    const finished = await watchedAmong(watched, window.map((row) => row.videoId));

    // One meta per title, not per row: a show with several part-watched
    // episodes is the normal shape of this list.
    // A film reads its meta; a show reads the episode index, the way Next Up does.
    const metas = new Map<string, any>();
    await warmSeriesIndex(userUUID, window.filter((row) => row.kind !== 'movie').map((row) => row.metaId));
    await mapWithConcurrency([...new Set(window.map((row) => row.metaId))], shelfConcurrency(), async (metaId) => {
      const row = window.find((r) => r.metaId === metaId)!;
      const meta = row.kind === 'movie' ? await fetchMeta(userUUID, 'movie', metaId) : await seriesIndex(userUUID, metaId);
      if (meta) metas.set(metaId, meta);
    });

    const items: any[] = [];
    for (const row of window) {
      let meta = metas.get(row.metaId);
      if (!meta) continue;

      if (row.kind === 'movie') {
        const item = metaToBaseItem(meta, row.mediaType, serverId, null);
        item.UserData = resumeUserData(item.Id, row, item.RunTimeTicks ?? null, finished.has(row.videoId));
        items.push(item);
        continue;
      }

      const parsed = parseStremioId(row.videoId);
      if (!parsed) continue;

      // An episode the index lacks may have aired since it was read.
      let target = await locateOneEpisode(meta, row.mediaType, encodeJellyfinId({ k: 'series', t: row.mediaType, i: String(meta.id) }), serverId, row.videoId, config ?? {});
      if (!target) {
        const fresh = await refreshSeriesIndex(userUUID, row.metaId);
        if (fresh) {
          meta = fresh;
          target = await locateOneEpisode(meta, row.mediaType, encodeJellyfinId({ k: 'series', t: row.mediaType, i: String(meta.id) }), serverId, row.videoId, config ?? {});
        }
      }
      if (!target) {
        logger.debug(`Resume row ${row.videoId} is not in its meta`);
        continue;
      }

      target.UserData = resumeUserData(target.Id, row, target.RunTimeTicks ?? null, finished.has(row.videoId));
      items.push(target);
    }

    // A play is held under every spelling of its title; the spellings build one item.
    const shown = new Set<string>();
    const distinct = items.filter((item) => !shown.has(item.Id) && shown.add(item.Id));
    const shelf = distinct.filter(keepsUnderProfileCap(config));
    res.json(itemList(await withRowArt(shelf, config, serverId), rows.length, startIndex));
    warmSeriesMetas(req, userUUID, shelf);
  }
  router.get(['/UserItems/Resume', '/Users/:userId/Items/Resume'], resumeHandler);

  const showAllowed = (config: any, meta: any): boolean => keepsUnderProfileCap(config)({ Type: 'Series', ...ratingFields(meta) });

  const seriesMetaFor = async (req: any) => {
    const descriptor = await decodeJellyfinId(String(req.params.seriesId));
    if (!descriptor || descriptor.k !== 'series') return null;
    const config = await loadConfig(req);
    const meta = await fetchMeta(req.params.userUUID, 'series', descriptor.i);
    return meta && showAllowed(config, meta) ? { descriptor, meta } : null;
  };

  router.get('/Shows/:seriesId/Seasons', async (req: any, res: any) => {
    const found = await seriesMetaFor(req);
    if (!found) {
      res.json(itemList([], 0, 0));
      return;
    }
    const seasons = await withSeasonAnimeIds(found.meta, buildSeasons(found.meta, found.descriptor.t, String(req.params.seriesId), serverIdFor(req.params.userUUID)));
    const seasonsConfig = await loadConfig(req);
    if (seasonsConfig) {
      await applyWatchedState(seasons, await watchedSnapshot(req.params.userUUID, seasonsConfig), req.params.userUUID, profileKey(seasonsConfig), seasonsConfig, {
        seriesVideos: seriesVideosOf(found.meta),
      });
    }
    res.json(itemList(seasons, seasons.length, 0));
  });

  router.get('/Shows/:seriesId/Episodes', async (req: any, res: any) => {
    const found = await seriesMetaFor(req);
    if (!found) {
      res.json(itemList([], 0, 0));
      return;
    }
    const raw = req.query.Season ?? req.query.season;
    let season: number | null = null;
    if (raw !== undefined) {
      const parsed = parseInt(String(raw), 10);
      if (Number.isFinite(parsed)) season = parsed;
    } else {
      const seasonId = req.query.SeasonId ?? req.query.seasonId;
      if (seasonId) {
        const seasonDescriptor = await decodeJellyfinId(String(seasonId));
        if (seasonDescriptor && seasonDescriptor.k === 'season') season = seasonDescriptor.s;
      }
    }

    const videos = episodeVideos(found.meta, season);
    const startItemId = req.query.StartItemId ?? req.query.startItemId;
    const adjacentTo = req.query.AdjacentTo ?? req.query.adjacentTo;
    const ids = startItemId || adjacentTo ? videos.map((video: any) => episodeIdOf(found.meta, video, found.descriptor.t)) : [];
    // A play queue starts at the episode being played, not the first.
    let from = 0;
    if (startItemId) {
      const at = ids.indexOf(normaliseJellyfinId(String(startItemId)));
      if (at > 0) from = at;
    }
    let to = videos.length;
    if (adjacentTo) {
      const at = ids.indexOf(normaliseJellyfinId(String(adjacentTo)), from);
      if (at < 0) to = from;
      else [from, to] = [Math.max(from, at - 1), Math.min(to, at + 2)];
    }
    const listed = to - from;
    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.max(1, qInt(req, 'Limit', listed || 1));
    const page = buildEpisodesOf(
      found.meta,
      videos.slice(Math.min(to, from + startIndex), Math.min(to, from + startIndex + limit)),
      found.descriptor.t,
      String(req.params.seriesId),
      serverIdFor(req.params.userUUID)
    );

    const episodesConfig = await loadConfig(req);
    if (episodesConfig) {
      await applyWatchedState(page, await watchedSnapshot(req.params.userUUID, episodesConfig), req.params.userUUID, profileKey(episodesConfig), episodesConfig);
    }
    res.json(itemList(page, listed, startIndex));
  });

  router.get('/Shows/NextUp', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 20)), 100);

    if (!config) {
      res.json(itemList([], 0, startIndex));
      return;
    }

    // Built once per shelf shape; every page is cut from it.
    const q = (name: string) => String(req.query[name] ?? req.query[name.charAt(0).toLowerCase() + name.slice(1)] ?? '');
    const digest = (await watchedSnapshot(userUUID, config)).fingerprint;
    const shape = nextUpShape(req.query);
    const series = q('SeriesId') || q('ParentId');
    const shelfKey = `${userUUID}:${profileKey(config)}:${sourceFor(config) ?? ''}:${shape}:${series}`;
    const memoKey = nextUpKey(userUUID, config, digest, shape, series);

    // A series page takes its row from the whole list when that is already built.
    if (series) {
      const wanted = await decodeJellyfinId(series);
      const showId = wanted?.k === 'series' ? wanted.i : null;
      const held = showId ? heldNextUp(nextUpKey(userUUID, config, digest, shape, '')) : undefined;
      const own = held?.filter((item) => nextUpRowIds.get(item) === showId) ?? [];
      if (own.length) {
        const page = own.slice(startIndex, startIndex + limit);
        res.json(itemList(page, own.length, startIndex));
        warmSeriesMetas(req, userUUID, page);
        return;
      }
    }

    let firstPending: number | null = null;
    const notePending = (at: number) => {
      if (firstPending === null || at < firstPending) firstPending = at;
    };
    const found = await memoNextUp(userUUID, memoKey, () => buildNextUp(req, userUUID, config, notePending), () => firstPending, {
      ms: envInt('JELLYFIN_NEXTUP_DEADLINE_MS', 10000, 1000),
      shelfKey,
    });
    const page = found.slice(startIndex, startIndex + limit);
    // A show's own page keeps its episode's picture.
    res.json(itemList(series ? page : await withRowArt(page, config, serverIdFor(userUUID)), found.length, startIndex));
    warmSeriesMetas(req, userUUID, page);
  });

  nextUpTracer = (userUUID, config, trace) => buildNextUp({ query: {} }, userUUID, config, undefined, trace);

  const nextUpFlag = (query: any, name: string, fallback: boolean): boolean => {
    const raw = query[name] ?? query[name.charAt(0).toLowerCase() + name.slice(1)];
    return raw === undefined ? fallback : String(raw).toLowerCase() === 'true';
  };
  // Keyed by what the flags mean, so an omitted flag and its default share one build.
  const nextUpShape = (query: any): string =>
    `${nextUpFlag(query, 'EnableResumable', true)}:${nextUpFlag(query, 'EnableRewatching', false)}`;
  const nextUpKey = (userUUID: string, config: any, digest: string, shape: string, series: string): string =>
    `${userUUID}:${profileKey(config)}:${digest}:${shape}:${series}`;
  // The candidate row's show id behind each built item, which a series page matches on.
  const nextUpRowIds = new WeakMap<object, string>();

  const buildNextUp = async (req: any, userUUID: string, config: any, notePending: (at: number) => void = () => {}, trace?: NextUpTrace): Promise<any[]> => {
    const t0 = Date.now();
    const lap = { snapshot: 0, resumable: 0, own: 0, meta: 0, episodes: 0, state: 0 };
    const snapshot = await watchedSnapshot(userUUID, config);
    lap.snapshot = Date.now() - t0;
    const followedTimes = upcomingFollowed(config, envInt('JELLYFIN_UPCOMING_DAYS', 90, 1));

    // The client's recency cutoff is deliberately not applied: the tracker's own
    // view of what is in progress is the one people expect to see.
    const includeResumable = nextUpFlag(req.query, 'EnableResumable', true);
    const includeRewatching = nextUpFlag(req.query, 'EnableRewatching', false);

    let resumable: Set<string> | null = null;
    const t1 = Date.now();
    if (!includeResumable) {
      const { videoIdAliases } = require('./aliases');
      resumable = new Set<string>();
      for (const row of await resumeSnapshot(userUUID, config)) {
        resumable.add(row.metaId);
        if (row.kind === 'episode') resumable.add(await showIdentity(row.metaId, config));
        for (const alias of await videoIdAliases(row.videoId, config)) {
          const parsed = parseStremioId(alias);
          if (parsed) resumable.add(parsed.base);
        }
      }
    }

    lap.resumable = Date.now() - t1;
    // The table first; a tracker adds the shows it knows that the table does not.
    const t2 = Date.now();
    const ownRows = await ownNextUpRows(userUUID, profileKey(config));
    // A show on hold stays off the shelf, but its own page still offers its next episode.
    const forShow = Boolean(req.query.SeriesId ?? req.query.seriesId ?? req.query.ParentId ?? req.query.parentId);
    const leftOut = (row: NextUpRow): 'dropped' | 'on-hold' | null =>
      snapshot.dropped.has(row.metaId) ? 'dropped' : !forShow && snapshot.onHold?.has(row.metaId) ? 'on-hold' : null;
    const own = ownRows.filter((row) => !leftOut(row));
    lap.own = Date.now() - t2;
    if (trace) {
      for (const row of ownRows) {
        const outcome = leftOut(row);
        if (outcome) trace(row, 'server', { outcome });
      }
      for (const row of snapshot.nextUp) if (snapshot.dropped.has(row.metaId)) trace(row, 'tracker', { outcome: 'dropped' });
    }
    const { homedRows } = require('./episodeHome');
    const home = <T extends { metaId: string; videoId?: string | null; mediaType: string }>(rows: T[]): Promise<T[]> => homedRows(userUUID, config, rows);
    const trackerRows = await home(snapshot.nextUp.filter((row) => !snapshot.dropped.has(row.metaId)));
    const sourceOf = (row: any): NextUpSource => (own.includes(row) ? 'server' : trackerRows.includes(row) ? 'tracker' : 'sequel');
    // One row per resolved show; the table's newest spelling first.
    const animeOnly = keepsAnimeOnly(config) && !(req.query.SeriesId ?? req.query.seriesId ?? req.query.ParentId ?? req.query.parentId);
    const sequels = await home((await animeSequels(snapshot)).nextUp);
    const offered = [...[...own].sort((a, b) => b.lastWatchedAt - a.lastWatchedAt), ...trackerRows, ...sequels]
      .filter((row) => {
        if (!animeOnly || isAnimeTitle(row.metaId, 'series')) return true;
        trace?.(row, sourceOf(row), { outcome: 'not-anime' });
        return false;
      });
    const identities = new Map<string, string>();
    await mapWithConcurrency([...new Set(offered.map((row) => row.metaId))], shelfConcurrency(), async (metaId) => {
      identities.set(metaId, await showIdentity(metaId, config));
    });
    const trackerTimes = new Map<string, Omit<NextUpRow, 'lastWatchedAt'>>();
    for (const row of [...trackerRows, ...(await home(await followedTimes))]) {
      if ((row.airsAt || row.aired) && !trackerTimes.has(row.metaId)) trackerTimes.set(row.metaId, row);
    }
    const taken = new Set<string>();
    const merged = offered
      .filter((row) => {
        const identity = identities.get(row.metaId) ?? row.metaId;
        if (taken.has(identity)) return false;
        taken.add(identity);
        return true;
      })
      .sort((a, b) => b.lastWatchedAt - a.lastWatchedAt);
    const sources = new Map(offered.map((row) => [row, sourceOf(row)]));
    const trackerRanks = new Map<string, number>();
    for (const row of trackerRows) {
      const identity = identities.get(row.metaId) ?? row.metaId;
      if (Number.isFinite(row.trackerRank) && !trackerRanks.has(identity)) trackerRanks.set(identity, row.trackerRank!);
    }

    // A series page asks for its own next episode; an unplayed show starts at the first.
    const seriesParam = req.query.SeriesId ?? req.query.seriesId ?? req.query.ParentId ?? req.query.parentId;
    let scoped = merged;
    if (seriesParam) {
      const wanted = await decodeJellyfinId(String(seriesParam));
      if (!wanted || wanted.k !== 'series') {
        return [];
      }
      const meta = await fetchMeta(userUUID, 'series', wanted.i);
      const matches = (row: any) => row.metaId === wanted.i || (meta && row.metaId === String(meta.id));
      scoped = merged.filter(matches);
      if (!scoped.length) {
        scoped = [{ metaId: wanted.i, videoId: null, season: 1, episode: 1, mediaType: wanted.t === 'anime' ? 'anime' : 'series', lastWatchedAt: 0 }];
      }
    }

    const counted = !includeRewatching && !seriesParam ? await seriesCountsAmong(snapshot, scoped.map((row) => row.metaId)) : new Map();
    const listedAt = Date.now();
    const rows = scoped.filter((row) => {
      if (resumable && (resumable.has(row.metaId) || resumable.has(identities.get(row.metaId) ?? row.metaId))) return false;
      if (!includeRewatching && !seriesParam) {
        const counts = counted.get(row.metaId);
        const timed = trackerTimes.get(row.metaId);
        const airedSinceCounted = Boolean(timed?.aired) || (timed?.airsAt ?? Infinity) <= listedAt;
        if (counts && counts.total > 0 && counts.watched >= counts.total && !airedSinceCounted) {
          trace?.(row, sources.get(row) ?? 'server', { outcome: 'finished', watched: counts.watched, total: counts.total });
          return false;
        }
      }
      return true;
    });
    if (!rows.length) {
      return [];
    }

    const serverId = serverIdFor(userUUID);

    // Every candidate is tried once; a page needs no second scan.
    const items: any[] = [];
    const identity: string[] = [];
    const availableAt: number[] = [];
    let skipped = 0;
    const located: Array<{ meta: any; episodes: any[]; target: any; walked: any[]; locate: (episodes: any[], metaId: string, videoId?: string | null) => Promise<any | undefined> } | undefined> = [];
    await warmSeriesIndex(userUUID, rows.map((row) => row.metaId));
    await mapWithConcurrency(rows, shelfConcurrency(), async (row, index) => {
      const locate = async (episodes: any[], metaId: string, videoId = row.videoId): Promise<any | undefined> =>
        videoId
          ? locateEpisode(episodes, videoId, row.mediaType, metaId, config)
          : episodes.find(
              (episode: any) =>
                episode.IndexNumber === row.episode &&
                (row.season === null || episode.ParentIndexNumber === row.season)
            );

      // An episode the index lacks that the tracker names means it has moved on.
      const tm = Date.now();
      let meta = await seriesIndex(userUUID, row.metaId);
      lap.meta += Date.now() - tm;
      if (!meta) {
        skipped += 1;
        logger.debug(`Next Up skipped ${row.metaId}: no meta`);
        trace?.(row, sources.get(row) ?? 'server', { outcome: 'no-meta' });
        return;
      }
      let seriesId = encodeJellyfinId({ k: 'series', t: row.mediaType, i: String(meta.id) });
      const te = Date.now();
      let episodes = buildEpisodes(meta, row.mediaType, seriesId, serverId, null);
      lap.episodes += Date.now() - te;
      let target = await locate(episodes, String(meta.id));
      if (!target) {
        const fresh = await refreshSeriesIndex(userUUID, row.metaId);
        if (fresh) {
          meta = fresh;
          seriesId = encodeJellyfinId({ k: 'series', t: row.mediaType, i: String(meta.id) });
          episodes = buildEpisodes(meta, row.mediaType, seriesId, serverId, null);
          target = await locate(episodes, String(meta.id));
        }
      }
      if (!target && !episodes.length && row.episode === 1 && row.airsAt && row.airsAt <= Date.now()) {
        target = episodeFromDate(meta, row, new Date(row.airsAt).toISOString(), seriesId, serverId);
        episodes = [target];
      }

      // The table and a tracker can name one show in different id spaces.
      identity[index] = meta._tmdbId ? `tmdb:${meta._tmdbId}` : meta._imdbId ? `imdb:${meta._imdbId}` : String(meta.id);

      if (!target) {
        skipped += 1;
        logger.debug(`Next Up skipped ${row.metaId}: ${row.videoId ?? `S${row.season ?? '?'}E${row.episode}`} is not among its ${episodes.length} episodes`);
        trace?.(row, sources.get(row) ?? 'server', { outcome: 'missing-episode', episodes: episodes.length, meta });
        return;
      }

      const walked = episodes.slice(episodes.indexOf(target)).filter((episode: any, i: number) => i === 0 || episode.ParentIndexNumber !== 0);
      located[index] = { meta, episodes, target, walked, locate };
    });

    // The table wins, so every show's first few episodes are read together; the first is nearly always it.
    const ts = Date.now();
    await applyWatchedState(located.flatMap((show) => show?.walked.slice(0, NEXT_UP_LOOKAHEAD) ?? []), snapshot, userUUID, profileKey(config));
    lap.state += Date.now() - ts;

    await mapWithConcurrency(rows, shelfConcurrency(), async (row, index) => {
      const show = located[index];
      if (!show) return;
      const { meta, episodes, target, walked, locate } = show;
      let next: any = walked.slice(0, NEXT_UP_LOOKAHEAD).find((episode: any) => episode.UserData?.Played !== true) ?? null;
      for (let at = NEXT_UP_LOOKAHEAD; at < walked.length && !next; at += NEXT_UP_LOOKAHEAD) {
        const ahead = walked.slice(at, at + NEXT_UP_LOOKAHEAD);
        await applyWatchedState(ahead, snapshot, userUUID, profileKey(config));
        next = ahead.find((episode: any) => episode.UserData?.Played !== true) ?? null;
      }
      const nowMs = Date.now();
      const borrowed = row.airsAt ? undefined : trackerTimes.get(row.metaId);
      const borrowedFits = Boolean(borrowed && next) && (
        (next.IndexNumber === borrowed!.episode && (borrowed!.season === null || next.ParentIndexNumber === borrowed!.season))
        || (Boolean(borrowed!.videoId) && (await locate(episodes, String(meta.id), borrowed!.videoId)) === next)
      );
      const airedAt = next === target && row.airsAt
        ? row.airsAt
        : borrowedFits
          ? borrowed!.airsAt ?? Math.min(Date.parse(next.PremiereDate || '') || nowMs, nowMs)
          : Date.parse(next?.PremiereDate || '');
      const traced = async (step: Omit<NextUpStep, 'meta' | 'watched' | 'total' | 'left' | 'leftMs' | 'newAt'>) => {
        if (!trace) return;
        const regular = episodes.filter((episode: any) => episode.ParentIndexNumber !== 0);
        await applyWatchedState(regular, snapshot, userUUID, profileKey(config));
        const aired = regular.filter((episode: any) => !(Date.parse(episode.PremiereDate || '') > nowMs));
        const position = new Map(episodes.map((episode: any, i: number) => [episode, i]));
        const from = step.outcome === 'shown' && next ? position.get(next) ?? Infinity : Infinity;
        // An undated episode after one that airs later has not aired either.
        const firstLater = regular.find((episode: any) => Date.parse(episode.PremiereDate || '') > nowMs);
        const until = firstLater ? position.get(firstLater) ?? Infinity : Infinity;
        const ahead = aired.filter((episode: any) => {
          const at = position.get(episode) ?? -1;
          return at >= from && at < until && episode.UserData?.Played !== true;
        });
        const runtimes = regular.map((episode: any) => Number(episode.RunTimeTicks) / 10_000).filter((ms: number) => ms > 0).sort((a: number, b: number) => a - b);
        const usual = runtimes.length ? runtimes[Math.floor(runtimes.length / 2)] : 0;
        const upcoming = regular.map((episode: any) => Date.parse(episode.PremiereDate || '')).filter((at: number) => at > nowMs);
        trace(row, sources.get(row) ?? 'server', {
          ...step,
          meta,
          watched: aired.filter((episode: any) => episode.UserData?.Played === true).length,
          total: aired.length,
          left: ahead.length,
          leftMs: usual ? Math.round(ahead.reduce((sum: number, episode: any) => sum + (Number(episode.RunTimeTicks) / 10_000 || usual), 0)) : null,
          newAt: upcoming.length ? Math.min(...upcoming) : null,
        });
      };
      if (!next) {
        skipped += 1;
        logger.debug(`Next Up skipped ${row.metaId}: every episode from ${target.Name} on is played`);
        await traced({ outcome: 'caught-up', from: episodeLabel(target) });
        return;
      }
      if (Number.isFinite(airedAt) && airedAt > nowMs) {
        notePending(airedAt);
        skipped += 1;
        logger.debug(`Next Up skipped ${row.metaId}: ${next.Name} airs ${next.PremiereDate}`);
        await traced({ outcome: 'airs-later', next: episodeLabel(next), airsAt: airedAt });
        return;
      }
      if (!Number.isFinite(airedAt) && episodes.some((episode: any) => Number.isFinite(Date.parse(episode?.PremiereDate || '')))) {
        skipped += 1;
        logger.debug(`Next Up skipped ${row.metaId}: ${next.Name} has no air date`);
        await traced({ outcome: 'no-air-date', next: episodeLabel(next) });
        return;
      }
      if (Number.isFinite(airedAt) && airedAt !== Date.parse(next.PremiereDate || '')) next.PremiereDate = new Date(airedAt).toISOString();
      const startedAt = Date.parse(next.UserData?.LastPlayedDate || '');
      items[index] = next;
      availableAt[index] = Math.max(row.lastWatchedAt || 0, Number.isFinite(airedAt) ? airedAt : 0, Number.isFinite(startedAt) ? startedAt : 0);
      if (availableAt[index] > 0) next.UserData = { ...next.UserData, LastPlayedDate: new Date(availableAt[index]).toISOString() };
      await traced({ outcome: 'shown', next: episodeLabel(next) });
    });

    const shown = new Set<string>();
    const capped = keepsUnderProfileCap(config);
    const rankOf = (row: any) => trackerRanks.get(identities.get(row.metaId) ?? row.metaId) ?? Number.MAX_SAFE_INTEGER;
    const found = items
      .map((item, index) => ({ item, row: rows[index], index }))
      .filter(({ item, row, index }) => {
        if (!item) return false;
        if (shown.has(identity[index])) {
          trace?.(row, sources.get(row) ?? 'server', { outcome: 'duplicate' });
          return false;
        }
        shown.add(identity[index]);
        if (capped(item)) return true;
        trace?.(row, sources.get(row) ?? 'server', { outcome: 'rating-cap' });
        return false;
      })
      .sort((a, b) => availableAt[b.index] - availableAt[a.index] || rankOf(a.row) - rankOf(b.row))
      .map(({ item, row }) => {
        nextUpRowIds.set(item, row.metaId);
        return item;
      });
    logger.info(`Next Up built for ${userUUID}: ${found.length} of ${rows.length} candidates (${own.length} own, ${snapshot.nextUp.length} tracker), ${skipped} skipped, in ${Date.now() - t0}ms (snapshot ${lap.snapshot}, resumable ${lap.resumable}, own rows ${lap.own}, meta ${lap.meta}, episodes ${lap.episodes}, summed over ${shelfConcurrency()} lanes; state ${lap.state} batched)`);
    return found;
  };

  // A new season of a show the user follows, and a watchlist film not out yet.
  router.get('/Shows/Upcoming', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const config = await loadConfig(req);
    const startIndex = Math.max(0, qInt(req, 'StartIndex', 0));
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 20)), 100);

    if (!config) {
      res.json(itemList([], 0, startIndex));
      return;
    }

    const digest = (await watchedSnapshot(userUUID, config)).fingerprint;
    const memoKey = `${userUUID}:${profileKey(config)}:upcoming:${upcomingMode(config)}${datesFilmsByHomeRelease(config) ? ':home' : ''}:${digest}`;
    const holdMs = upcomingHoldMs();
    const ordered = await memoNextUp(userUUID, memoKey, () => buildUpcoming(userUUID, config), (items) =>
      items
        .map((item) => Date.parse(item?.PremiereDate || ''))
        .map((at) => (at > Date.now() ? at : at + holdMs))
        .filter((at) => at > Date.now())
        .sort((a, b) => a - b)[0] ?? null
    );
    res.json(itemList(ordered.slice(startIndex, startIndex + limit), ordered.length, startIndex));
  });

  // Tracker-followed shows are all checked; watchlisted and locally known ones are capped.
  const showsInView = async (userUUID: string, config: any, days: number) => {
    const watchlistLimit = envInt('JELLYFIN_UPCOMING_WATCHLIST_LIMIT', 100, 1);
    const [snapshot, resume, own, followedFeed, listed] = await Promise.all([
      watchedSnapshot(userUUID, config),
      resumeSnapshot(userUUID, config),
      ownNextUpRows(userUUID, profileKey(config)),
      upcomingFollowed(config, days),
      watchlistEntries(userUUID, config, watchlistLimit).catch(() => ({ entries: [] as any[] })),
    ]);
    const { homedRows } = require('./episodeHome');
    const [trackerRows, caughtUp, following] = await Promise.all([
      homedRows(userUUID, config, snapshot.nextUp) as Promise<NextUpRow[]>,
      homedRows(userUUID, config, followedFeed) as Promise<UpcomingRow[]>,
      homedRows(userUUID, config, snapshot.following) as Promise<typeof snapshot.following>,
    ]);
    const shows = new Map<string, string>();
    for (const row of [...caughtUp, ...following]) {
      if (!shows.has(row.metaId) && !snapshot.dropped.has(row.metaId)) shows.set(row.metaId, row.mediaType);
    }
    const watchlisted = listed.entries
      .filter((entry: any) => entryItemType(entry) === 'Series' && !snapshot.dropped.has(entry.metaId))
      .slice(0, watchlistLimit);
    for (const entry of watchlisted) {
      if (!shows.has(entry.metaId)) shows.set(entry.metaId, entry.mediaType);
    }
    let local = 0;
    const localCap = envInt('JELLYFIN_UPCOMING_LOCAL_SHOWS', 60, 0);
    for (const row of [...own, ...trackerRows, ...resume.filter((r) => r.kind === 'episode')].filter((r) => !snapshot.dropped.has(r.metaId))) {
      if (shows.has(row.metaId)) continue;
      if (local >= localCap) break;
      shows.set(row.metaId, row.mediaType);
      local += 1;
    }
    const followed = [...shows.entries()].filter(([metaId]) => !keepsAnimeOnly(config) || isAnimeTitle(metaId, 'series'));
    const sequels = (await homedRows(userUUID, config, (await animeSequels(snapshot)).upcoming) as UpcomingRow[]).filter((row) => !shows.has(row.metaId));
    return { snapshot, caughtUp, followed, sequels, trackerRows };
  };

  const onePerEpisode = async (episodes: any[], config: any): Promise<any[]> => {
    const { videoIdAliases } = require('./aliases');
    const { stremioIdFor } = require('./idsCodec');
    const { perEntryAnime } = require('./watchlistSources');
    const keepsAnime = perEntryAnime(config);
    const spelled = await Promise.all(episodes.map(async (episode) => {
      const descriptor = await decodeJellyfinId(String(episode.Id));
      const videoId = descriptor ? stremioIdFor(descriptor) : null;
      return { episode, anime: descriptor?.k === 'episode' && descriptor.t === 'anime', spellings: videoId ? [videoId, ...(await videoIdAliases(videoId, config))] : [String(episode.Id)] };
    }));
    const kept: typeof spelled = [];
    for (const entry of spelled) {
      const held = kept.findIndex((other) => other.spellings.some((spelling) => entry.spellings.includes(spelling)));
      if (held === -1) kept.push(entry);
      else if (kept[held].anime !== entry.anime && entry.anime === keepsAnime) kept[held] = entry;
    }
    return kept.map((entry) => entry.episode);
  };

  const sequelPremieres = async (userUUID: string, rows: UpcomingRow[], keep: (at: number) => boolean, seen: Set<string>, config: any = {}): Promise<any[]> => {
    const serverId = serverIdFor(userUUID);
    const out: any[] = [];
    await mapWithConcurrency(rows.filter((row) => row.airsAt && keep(row.airsAt)), shelfConcurrency(), async (row) => {
      const meta = await seriesIndex(userUUID, row.metaId);
      if (!meta) return;
      const identity = meta._tmdbId ? `tmdb:${meta._tmdbId}` : meta._imdbId ? `imdb:${meta._imdbId}` : String(meta.id);
      if (seen.has(identity)) return;
      seen.add(identity);
      const premiere = new Date(row.airsAt as number).toISOString();
      const seriesId = encodeJellyfinId({ k: 'series', t: row.mediaType, i: String(meta.id) });
      const episode = (row.videoId
        ? await locateOneEpisode(meta, row.mediaType, seriesId, serverId, row.videoId, config)
        : buildEpisodes(meta, row.mediaType, seriesId, serverId, null).find((e: any) => e.IndexNumber === row.episode))
        ?? episodeFromDate(meta, row, premiere, seriesId, serverId);
      episode.PremiereDate = premiere;
      out.push(episode);
    });
    return out;
  };

  const serverWatchlistItems = async (userUUID: string, config: any, serverId: string, wanted: Set<string> | null): Promise<any[] | null> => {
    if (require('./watchlistSources').watchlistPicks(config).size) return null;
    const { isServerWatchlistCatalog, serverWatchlistMediaType } = require('../serverWatchlist');
    const shelves = (await getCatalogs(userUUID, config)).filter((catalog: any) => {
      const mediaType = isServerWatchlistCatalog(catalog.id) ? serverWatchlistMediaType(catalog.id) : undefined;
      if (!mediaType || !wanted) return Boolean(mediaType);
      return mediaType === 'all' || mediaType === 'anime' ? wanted.has('Movie') || wanted.has('Series') : wanted.has(mediaType === 'movie' ? 'Movie' : 'Series');
    });
    if (!shelves.length) return null;
    const cap = envInt('SERVER_WATCHLIST_MAX_ITEMS', 500, 1);
    const { viewerProfile } = require('./viewer');
    const listed: any[] = await database.listWatchlist(userUUID, viewerProfile()).catch(() => []);
    const addedAt = new Map(listed.filter((row) => Number(row.listed)).map((row) => [String(row.meta_id), Number(row.updated_at) || 0]));
    const items: any[] = [];
    const seen = new Set<string>();
    for (const catalog of shelves) {
      const window = await fetchWindow(userUUID, { ...catalog, unreleased: true }, 0, cap, {}, undefined, profileTags(config)).catch(() => ({ items: [] as any[] }));
      for (const meta of window.items) {
        const item = metaToBaseItem(meta, serverWatchlistMediaType(catalog.id), serverId, null);
        if (seen.has(String(meta.id)) || (wanted && !wanted.has(item.Type))) continue;
        seen.add(String(meta.id));
        item.UserData = { ...item.UserData, IsFavorite: true, ...(clientHasOwnWatchlist() ? { Likes: true } : {}) };
        const at = addedAt.get(String(meta.id));
        if (at) item.DateCreated = new Date(at).toISOString();
        items.push(item);
      }
    }
    return items.filter(keepsUnderProfileCap(config));
  };

  const datesFilmsByHomeRelease = (config: any): boolean => config?.jellyfinFilmDates === 'home';

  /**
   * When a film counts as out: its release date, or with home release dating, the first digital,
   * physical or TV release anywhere. NaN leaves it out, as a film with no home release yet is.
   */
  const filmOutAt = async (userUUID: string, meta: any, released: number, byHome: boolean): Promise<number> => {
    if (!byHome) return released;
    const { homeReleaseAt } = require('../../utils/releaseAvailability');
    let home: number | null | undefined = homeReleaseAt(meta);
    if (home === undefined && !(released < Date.now() - HOME_RELEASE_LOOKBACK_MS)) {
      home = homeReleaseAt(await fetchMeta(userUUID, 'movie', String(meta.id)).catch(() => null));
    }
    if (home === undefined) return released;
    return home ?? NaN;
  };

  /** Watchlisted films, from every watchlist, whose release date passes `keep`. `listed` gathers every film read, kept or not. */
  const watchlistFilms = async (userUUID: string, config: any, keep: (at: number) => boolean, seen: Set<string> = new Set(), listed: Set<string> = new Set()): Promise<any[]> => {
    const serverId = serverIdFor(userUUID);
    const filmLimit = envInt('JELLYFIN_UPCOMING_WATCHLIST_LIMIT', 100, 1);
    const byHome = datesFilmsByHomeRelease(config);
    const films: any[] = [];
    const addFilm = async (meta: any, type: string) => {
      const item = metaToBaseItem(meta, type, serverId, null);
      if (item.Type !== 'Movie') return;
      for (const key of filmKeys(meta)) listed.add(key);
      if (seen.has(item.Id)) return;
      const at = await filmOutAt(userUUID, meta, Date.parse(item?.PremiereDate || ''), byHome);
      if (!keep(at) || seen.has(item.Id)) return;
      if (keepsAnimeOnly(config) && !isAnimeTitle(String(meta.id), 'movie')) return;
      if (byHome) item.PremiereDate = new Date(at).toISOString();
      seen.add(item.Id);
      films.push(item);
    };
    const watchlists = (await getCatalogs(userUUID, config)).filter(
      (catalog: any) => /\.watchlist\b/.test(catalog.id) && (collectionTypeFor(catalog.type) === 'movies' || catalog.type === 'all')
    );
    await mapWithConcurrency(watchlists, 2, async (catalog: any) => {
      const window = await fetchWindow(userUUID, { ...catalog, unreleased: true }, 0, filmLimit, {}, undefined, profileTags(config))
        .catch(() => ({ items: [] as any[], hasMore: false }));
      const listedFilms = catalog.type === 'all' ? window.items.filter((meta: any) => meta?.type === 'movie') : window.items;
      await mapWithConcurrency(listedFilms, shelfConcurrency(), (meta: any) => addFilm(meta, catalog.type === 'all' ? 'movie' : catalog.type));
    });
    const saved = (await watchlistEntries(userUUID, config, filmLimit).catch(() => ({ entries: [] as any[] }))).entries
      .filter((entry: any) => entryItemType(entry) === 'Movie')
      .slice(0, filmLimit);
    await mapWithConcurrency(saved, shelfConcurrency(), async (entry: any) => {
      const meta = await fetchMeta(userUUID, 'movie', entry.metaId).catch(() => null);
      if (meta) await addFilm(meta, 'movie');
    });
    return films;
  };

  const heldCalendar = async (userUUID: string, config: any, from: number, to: number, withFilms = false): Promise<any[]> => {
    const digest = (await watchedSnapshot(userUUID, config)).fingerprint;
    const blockMs = envInt('JELLYFIN_CALENDAR_BLOCK_DAYS', 120, 7) * 24 * 60 * 60 * 1000;
    const popular = withFilms ? popularReleasesKey(config) : '';
    const starts: number[] = [];
    for (let start = Math.floor(from / blockMs) * blockMs; start <= to; start += blockMs) starts.push(start);
    let whole: Promise<any[]> | null = null;
    const span = () => (whole ??= buildCalendar(userUUID, config, starts[0], starts[starts.length - 1] + blockMs - 1, withFilms));
    const blocks = await Promise.all(starts.map((start) => {
      const memoKey = `${userUUID}:${profileKey(config)}:calendar:${start}:${blockMs}:${digest}${withFilms ? (datesFilmsByHomeRelease(config) ? ':films-home' : ':films') : ''}${popular}`;
      const inBlock = (item: any) => {
        const at = Date.parse(item?.PremiereDate || '');
        return at >= start && at < start + blockMs;
      };
      return memoNextUp(userUUID, memoKey, async () => (await span()).filter(inBlock), (built) =>
        built.length === 0 ? Date.now() + envInt('JELLYFIN_CALENDAR_EMPTY_TTL', 30, 1) * 1000 : null);
    }));
    const inRange = blocks.flat().filter((item) => {
      const at = Date.parse(item?.PremiereDate || '');
      return at >= from && at <= to;
    });
    return popular ? oneDatePerFilm(inRange) : inRange;
  };
  calendarReader = heldCalendar;

  searchReader = {
    catalogs: async (userUUID: string, config: any) =>
      // A collection opens as a set of films, which the dashboard's title page does not show.
      getSearchableCatalogs(await getCatalogs(userUUID, config)).filter((catalog: any) => !isBoxSetCatalog(catalog)).map((catalog: any) => ({ id: String(catalog.id), type: String(catalog.type), name: String(catalog.name ?? catalog.id) })),
    run: async (userUUID: string, config: any, catalog: { id: string; type: string }, term: string) =>
      (await fetchCatalogPage(userUUID, catalog.type, catalog.id, { search: term, light: '1' }, profileTags(config))) ?? [],
  };

  titleReader = async (userUUID: string, config: any, itemId: string) => {
    const descriptor = await decodeJellyfinId(itemId);
    if (!descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'series')) return null;
    const meta = await fetchMeta(userUUID, descriptor.k, descriptor.i);
    if (!meta) return null;
    const serverId = serverIdFor(userUUID);
    const item = metaToBaseItem(meta, descriptor.t, serverId, null);
    if (item.Type === 'BoxSet') return null;
    item.Id = normaliseJellyfinId(itemId);
    const episodes = descriptor.k === 'series' ? buildEpisodes(meta, descriptor.t, item.Id, serverId, null) : [];
    const seasons = descriptor.k === 'series' ? buildSeasons(meta, descriptor.t, item.Id, serverId) : [];
    const profile = profileKey(config);
    await applyWatchedState([item, ...episodes], await watchedSnapshot(userUUID, config), userUUID, profile, config);
    await applyRatings([item, ...episodes], userUUID, profile);
    const { applyWatchlistState } = require('./watchlist');
    await applyWatchlistState([item], userUUID, config, new Map([[item.Id, descriptor]]));
    return { meta, item, episodes, seasons };
  };

  personReader = {
    detail: async (userUUID: string, config: any, personId: string) => {
      const descriptor = await decodeJellyfinId(personId);
      if (!descriptor || descriptor.k !== 'person') return null;
      const person = await resolvePerson(config, descriptor);
      if (!person) return null;
      const credits = await personCredits(config, person);
      return { item: personItem(personId, serverIdFor(userUUID), descriptor.n, person), credits };
    },
    titles: (userUUID: string, config: any, personId: string, types: string | undefined, roles: string[], start: number, take: number, ascending: boolean) =>
      personItems(userUUID, config, serverIdFor(userUUID), personId, types, roles, start, take, ascending),
  };

  const buildCalendar = async (userUUID: string, config: any, from: number, to: number, withFilms = false): Promise<any[]> => {
    const serverId = serverIdFor(userUUID);
    const profile = profileKey(config);
    const premiereAt = (item: any): number => Date.parse(item?.PremiereDate || '');
    const { snapshot, caughtUp, followed, sequels, trackerRows } = await showsInView(userUUID, config, envInt('JELLYFIN_UPCOMING_DAYS', 90, 1));
    const timed = new Map<string, Array<{ videoId?: string | null; season: number | null; episode: number; airsAt: number }>>();
    for (const row of [...trackerRows, ...caughtUp]) {
      if (!row.airsAt) continue;
      const list = timed.get(row.metaId) || [];
      list.push({ videoId: row.videoId, season: row.season ?? null, episode: row.episode, airsAt: row.airsAt });
      timed.set(row.metaId, list);
    }

    const seenShows = new Set<string>();
    const seenEpisodes = new Set<string>();
    const dated: any[] = [];
    await warmSeriesIndex(userUUID, followed.map(([metaId]) => metaId));
    await mapWithConcurrency(followed, shelfConcurrency(), async ([metaId, mediaType]) => {
      const meta = await seriesIndex(userUUID, metaId);
      if (!meta) return;
      const identity = meta._tmdbId ? `tmdb:${meta._tmdbId}` : meta._imdbId ? `imdb:${meta._imdbId}` : String(meta.id);
      if (seenShows.has(identity)) return;
      seenShows.add(identity);
      const seriesId = encodeJellyfinId({ k: 'series', t: mediaType, i: String(meta.id) });
      const episodes = buildEpisodes(meta, mediaType, seriesId, serverId, null)
        .filter((episode: any) => episode.ParentIndexNumber !== 0);
      for (const row of timed.get(metaId) || []) {
        const episode = row.videoId
          ? await locateEpisode(episodes, row.videoId, mediaType, String(meta.id), config)
          : episodes.find((e: any) => e.IndexNumber === row.episode && (row.season === null || e.ParentIndexNumber === row.season));
        if (episode) episode.PremiereDate = new Date(row.airsAt).toISOString();
      }
      for (const episode of episodes) {
        const at = premiereAt(episode);
        if (!Number.isFinite(at) || at < from || at > to || seenEpisodes.has(episode.Id)) continue;
        seenEpisodes.add(episode.Id);
        dated.push(episode);
      }
    });
    for (const episode of await sequelPremieres(userUUID, sequels, (at) => at >= from && at <= to, seenShows, config)) {
      if (seenEpisodes.has(episode.Id)) continue;
      seenEpisodes.add(episode.Id);
      dated.push(episode);
    }
    if (withFilms) {
      const listed = new Set<string>();
      dated.push(...(await watchlistFilms(userUUID, config, (at) => Number.isFinite(at) && at >= from && at <= to, undefined, listed)));
      dated.push(...(await popularReleases(userUUID, config, serverId, from, to, listed)));
    }

    await applyWatchedState(dated, snapshot, userUUID, profile);
    return dated
      .filter(keepsUnderProfileCap(config))
      .sort((a, b) => premiereAt(a) - premiereAt(b));
  };

  const upcomingHoldMs = (): number => envInt('JELLYFIN_UPCOMING_HOLD_HOURS', 12, 0) * 60 * 60 * 1000;

  const upcomingMode = (config: any): 'caught-up' | 'airing' => {
    const mode = String(require('../settingsService').getSetting('JELLYFIN_UPCOMING_MODE') || 'user');
    if (mode === 'caught-up' || mode === 'airing') return mode;
    return config?.jellyfinUpcomingMode === 'airing' ? 'airing' : 'caught-up';
  };

  const buildUpcoming = async (userUUID: string, config: any): Promise<any[]> => {
    const now = Date.now();
    const days = envInt('JELLYFIN_UPCOMING_DAYS', 90, 1);
    const horizon = now + days * 24 * 60 * 60 * 1000;
    const serverId = serverIdFor(userUUID);
    const profile = profileKey(config);
    const premiereAt = (item: any): number => Date.parse(item?.PremiereDate || '');
    const within = (at: number): boolean => Number.isFinite(at) && at > now && at <= horizon;
    const holdMs = upcomingHoldMs();
    const lately = (at: number): boolean => Number.isFinite(at) && at <= now && at > now - holdMs;
    const airing = upcomingMode(config) === 'airing';

    const { snapshot, caughtUp, followed, sequels, trackerRows } = await showsInView(userUUID, config, days);

    let nextUpShows: Promise<Set<string>> | null = null;
    const inNextUp = async (metaId: string): Promise<boolean> => {
      nextUpShows ??= (async () => {
        let firstPending: number | null = null;
        const notePending = (at: number) => {
          if (firstPending === null || at < firstPending) firstPending = at;
        };
        const items = await memoNextUp(
          userUUID,
          nextUpKey(userUUID, config, snapshot.fingerprint, nextUpShape({}), ''),
          () => buildNextUp({ query: {} }, userUUID, config, notePending),
          () => firstPending
        );
        const shows = new Set<string>();
        for (const item of items) {
          const series = item?.SeriesId ? await decodeJellyfinId(String(item.SeriesId)) : null;
          if (series?.k === 'series') shows.add(await showIdentity(String(series.i), config));
        }
        return shows;
      })();
      return (await nextUpShows).has(await showIdentity(metaId, config));
    };
    const named = new Map<string, NextUpRow>();
    for (const row of trackerRows) if (row.airsAt || row.aired) named.set(row.metaId, row);
    // MDBList names each followed show's next episode and when it airs, in progress or not,
    // so its time is used only once the show passes the caught-up check below.
    const timed = new Map<string, (typeof caughtUp)[number]>();
    for (const row of caughtUp) if (row.airsAt) timed.set(row.metaId, row);

    const seen = new Set<string>();
    const premieres: any[] = [];
    await warmSeriesIndex(userUUID, followed.map(([metaId]) => metaId));
    await mapWithConcurrency(followed, shelfConcurrency(), async ([metaId, mediaType]) => {
      const meta = await seriesIndex(userUUID, metaId);
      if (!meta) return;
      const identity = meta._tmdbId ? `tmdb:${meta._tmdbId}` : meta._imdbId ? `imdb:${meta._imdbId}` : String(meta.id);
      if (seen.has(identity)) return;
      seen.add(identity);
      const seriesId = encodeJellyfinId({ k: 'series', t: mediaType, i: String(meta.id) });
      const episodes = buildEpisodes(meta, mediaType, seriesId, serverId, null)
        .filter((episode: any) => episode.ParentIndexNumber !== 0);
      const row = named.get(metaId);
      if (row) {
        const episode = row.videoId
          ? await locateEpisode(episodes, row.videoId, mediaType, String(meta.id), config)
          : episodes.find((e: any) => e.IndexNumber === row.episode && (row.season === null || e.ParentIndexNumber === row.season));
        if (row.airsAt && within(row.airsAt)) {
          if (episode) {
            episode.PremiereDate = new Date(row.airsAt as number).toISOString();
            premieres.push(episode);
          }
          return;
        }
        // Aired and, by the tracker, unwatched: Next Up's business unless the table says it was played.
        if (episode) await applyWatchedState([episode], snapshot, userUUID, profile);
        if (episode && episode.UserData?.Played !== true && row.airsAt && lately(row.airsAt) && !(await inNextUp(metaId))) {
          episode.PremiereDate = new Date(row.airsAt as number).toISOString();
          premieres.push(episode);
          return;
        }
        if (!airing && (!episode || episode.UserData?.Played !== true)) return;
      }
      const stillDue = async (episode: any): Promise<boolean> => {
        await applyWatchedState([episode], snapshot, userUUID, profile);
        return episode.UserData?.Played !== true && !(airing && (await inNextUp(metaId)));
      };
      // The episode the tracker names, at the time it gives, before the metadata's guess:
      // the metadata often has only a day, or no date yet.
      let next: any;
      const timedRow = timed.get(metaId);
      if (timedRow) {
        const named = timedRow.videoId
          ? await locateEpisode(episodes, timedRow.videoId, mediaType, String(meta.id), config)
          : episodes.find((e: any) => e.IndexNumber === timedRow.episode && (timedRow.season === null || e.ParentIndexNumber === timedRow.season));
        if (named) named.PremiereDate = new Date(timedRow.airsAt as number).toISOString();
        if (named && within(timedRow.airsAt as number)) next = named;
        else if (named && lately(timedRow.airsAt as number) && (await stillDue(named))) next = named;
      }
      if (!next) {
        const candidates = episodes
          .filter((episode: any) => within(premiereAt(episode)) || lately(premiereAt(episode)))
          .sort((a: any, b: any) => premiereAt(a) - premiereAt(b));
        for (const candidate of candidates) {
          if (within(premiereAt(candidate))) {
            next = candidate;
            break;
          }
          if (await stillDue(candidate)) {
            next = candidate;
            break;
          }
        }
      }
      if (!next) return;
      const nextAt = premiereAt(next);
      const nextAired = nextAt <= now;
      // Only a show the user is caught up on: an aired episode still unwatched
      // is Next Up's business. The snapshot answers for most; the table is
      // asked only about aired episodes it does not hold.
      const aired = airing ? [] : episodes.filter((episode: any) => {
        const at = premiereAt(episode);
        return Number.isFinite(at) && at <= now && (!nextAired || (episode !== next && at < nextAt));
      });
      const { stremioIdFor } = require('./idsCodec');
      const unknown: any[] = [];
      const held: string[] = [];
      const airedIds = new Map<any, string | null>();
      for (const episode of aired) {
        const d = await decodeJellyfinId(String(episode.Id));
        airedIds.set(episode, d ? stremioIdFor(d) : null);
      }
      const onTracker = await watchedAmong(snapshot, [...airedIds.values()].filter(Boolean) as string[]);
      for (const [episode, videoId] of airedIds) {
        if (!videoId || !onTracker.has(videoId)) unknown.push(episode);
        else held.push(videoId);
      }
      if (unknown.length) {
        await applyWatchedState(unknown, snapshot, userUUID, profile);
        if (unknown.some((episode: any) => episode.UserData?.Played !== true)) return;
      }
      // A watch the tracker holds that the table unmarked by hand still counts as unplayed.
      if (held.length) {
        const database: any = require('../database');
        const rows: Map<string, any> = await database.getPlaystates(userUUID, held, profile);
        for (const row of rows.values()) if (row && !row.played) return;
      }
      await applyWatchedState([next], snapshot, userUUID, profile);
      if (next.UserData?.Played === true) return;
      if (nextAired && (await inNextUp(metaId))) return;
      premieres.push(next);
    });

    premieres.push(...(await sequelPremieres(userUUID, sequels, within, seen, config)));
    const films = await watchlistFilms(userUUID, config, within, seen);

    return [...(await onePerEpisode(premieres, config)), ...films]
      .filter(keepsUnderProfileCap(config))
      .sort((a, b) => premiereAt(a) - premiereAt(b));
  };

  router.get(['/Items/:itemId/Similar', '/Movies/:itemId/Similar', '/Shows/:itemId/Similar'], async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const limit = Math.min(Math.max(1, qInt(req, 'Limit', 12)), 40);
    const config = await loadConfig(req);
    const descriptor = await decodeJellyfinId(String(req.params.itemId));
    if (!config || !descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'series')) {
      res.json(itemList([], 0, 0));
      return;
    }

    const meta = await fetchMeta(userUUID, descriptor.k, descriptor.i);
    if (!meta) {
      res.json(itemList([], 0, 0));
      return;
    }

    const serverId = serverIdFor(userUUID);
    const rows = await similarTitles(config, meta, descriptor.k);
    const capped = hasAgeRatingCap(config);
    const picked = capped ? rows : rows.slice(0, limit);
    const cards = await titleCards(config, userUUID, picked);
    const items = cards.flatMap((card: any, i: number) => (card ? [metaToBaseItem(card, picked[i].type, serverId, null)] : []))
      .filter(keepsUnderProfileCap(config))
      .slice(0, limit);
    await applyWatchedState(items, await watchedSnapshot(userUUID, config), userUUID, profileKey(config), config);
    res.json(itemList(items, items.length, 0));
  });

  router.get('/AudioFingerprints/:itemId', async (req: any, res: any) => {
    const config = await loadConfig(req);
    const items = config ? await listSeasonFingerprints(req.params.itemId, req.query.Kind ?? req.query.kind, config) : null;
    if (!items) {
      res.status(400).json({ Message: 'An episode and a kind of intro or credits expected' });
      return;
    }
    res.json({ Items: items });
  });
  router.post('/AudioFingerprints/:itemId', async (req: any, res: any) => {
    const config = await loadConfig(req);
    if (!config || !(await saveSeasonFingerprint(req.params.itemId, req.body, config, String(req.params.userUUID)))) {
      res.status(400).json({ Message: 'An episode, a kind, StartMs and Points expected' });
      return;
    }
    res.status(204).end();
  });

  router.get('/MediaSegments/:itemId', async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const itemId = normaliseJellyfinId(String(req.params.itemId));
    const config = await loadConfig(req);
    const descriptor = await decodeJellyfinId(itemId);
    if (!config || !descriptor || (descriptor.k !== 'movie' && descriptor.k !== 'episode')) {
      res.json(itemList([], 0, 0));
      return;
    }

    const wanted = String(req.query.includeSegmentTypes ?? req.query.IncludeSegmentTypes ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const segments = await itemSegments(userUUID, config, descriptor, itemId);

    const items = segments
      .filter((segment) => !wanted.length || wanted.includes(segment.type))
      .map((segment) => ({
        Id: segmentId(itemId, segment.type as SegmentType),
        ItemId: itemId,
        Type: segment.type,
        StartTicks: Math.round(segment.startMs * 10000),
        EndTicks: Math.round(segment.endMs * 10000),
      }));
    res.json(itemList(items, items.length, 0));
  });

  router.post(['/Collections', '/Collections/:collectionId/Items'], (_req: any, res: any) => {
    res.status(403).json({ Message: 'Collections are edited in the AIOMetadata configuration' });
  });
  router.delete('/Collections/:collectionId/Items', (_req: any, res: any) => {
    res.status(403).json({ Message: 'Collections are edited in the AIOMetadata configuration' });
  });

  router.get('/Items/Counts', (_req: any, res: any) => {
    res.json({
      MovieCount: 0,
      SeriesCount: 0,
      EpisodeCount: 0,
      ArtistCount: 0,
      ProgramCount: 0,
      TrailerCount: 0,
      SongCount: 0,
      AlbumCount: 0,
      MusicVideoCount: 0,
      BoxSetCount: 0,
      BookCount: 0,
      ItemCount: 0,
    });
  });

  /** Items by id as a listing shows them, in the order asked; one that does not build is left out. */
  async function itemsForIds(req: any, ids: string[], lookup: boolean, concurrency: number): Promise<any[]> {
    const built = await mapWithConcurrency(ids, concurrency, async (id: string) => {
      const captured: any[] = [];
      // query and params are prototype getters, so a spread would lose them.
      const forged = Object.create(req, {
        params: { value: { ...req.params, itemId: id, listed: true, lookup, skipWatched: true }, enumerable: true },
        query: { value: req.query, enumerable: true },
      });
      await singleItemHandler(
        forged,
        { json: (body: any) => captured.push(body), status: () => ({ json: () => undefined, end: () => undefined }) }
      );
      return captured[0]?.Id ? captured[0] : null;
    });
    const items = built.filter(Boolean);
    // Watched state goes on the whole list at once; a season has its own, read with its show's episodes.
    const unstated = items.filter((item: any) => item.Type !== 'Season');
    const config = unstated.length ? await loadConfig(req).catch(() => null) : null;
    if (config) await applyWatchedState(unstated, await watchedSnapshot(req.params.userUUID, config), req.params.userUUID, profileKey(config), config);
    return items;
  }

  const playlistDeps: PlaylistRouteDeps = {
    buildItems: (req, ids) => itemsForIds(req, ids, false, playlistConcurrency()),
  };
  itemsReader = playlistDeps.buildItems;

  async function singleItemHandler(req: any, res: any): Promise<void> {
    if (!req.params.listed) noteWantsPeople(true);
    const userUUID = req.params.userUUID;
    const decoded: any = await decodeLiveId(req.params.itemId);
    if (!decoded) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }

    if (decoded.k === 'marker') {
      const forged = Object.create(req, {
        params: { value: { ...req.params, itemId: decoded.i, forceSources: true }, enumerable: true },
        query: { value: req.query, enumerable: true },
      });
      await singleItemHandler(forged, res);
      return;
    }

    const live = await liveItem(req, liveTv, decoded);
    if (live) {
      if (live.status === 200) res.json(live.body);
      else res.status(live.status).json(live.body);
      return;
    }
    const descriptor: Descriptor = decoded;

    if (descriptor.k === 'playlist' || descriptor.k === 'playlists') {
      const item = await playlistAsItem(req, playlistDeps, descriptor);
      if (item) res.json(item);
      else res.status(404).json({ Message: 'Item not found' });
      return;
    }

    if (descriptor.k === 'person') {
      const config = await loadConfig(req);
      const person = config ? await resolvePerson(config, descriptor) : null;
      res.json(personItem(String(req.params.itemId), serverIdFor(userUUID), descriptor.n, person));
      return;
    }

    if (descriptor.k === 'studio') {
      res.json(namedItem('Studio', descriptor.n, String(req.params.itemId), serverIdFor(userUUID)));
      return;
    }

    if (descriptor.k === 'episode') {
      const found = await seriesForEpisode(userUUID, await loadConfig(req), descriptor);
      if (!found || !showAllowed(await loadConfig(req), found.meta)) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }
      const { meta, seriesId } = found;
      // Numbering can differ between the series meta and the one an episode's
      // own id resolves to, so the guid is matched rather than the index.
      const wanted = normaliseJellyfinId(String(req.params.itemId));
      const episode = await episodeItemFor(meta, descriptor, seriesId, serverIdFor(userUUID), wanted, (await loadConfig(req)) ?? {});
      if (!episode) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }

      await attachSourcesInTime(req, episode, descriptor, String(req.params.itemId));

      const episodeConfig = await loadConfig(req);
      if (episodeConfig && !req.params.skipWatched) {
        await applyWatchedState([episode], await watchedSnapshot(userUUID, episodeConfig), userUUID, profileKey(episodeConfig), episodeConfig);
      }

      res.json(episode);
      return;
    }

    // A season is an item a client opens directly, and answering 404 leaves it
    // waiting on a page it will never get.
    if (descriptor.k === 'season') {
      const meta = await fetchMeta(userUUID, 'series', descriptor.i);
      if (!meta || !showAllowed(await loadConfig(req), meta)) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }

      const serverId = serverIdFor(userUUID);
      const seriesId = encodeSeriesId(descriptor);
      const season = buildSeasons(meta, descriptor.t, seriesId, serverId)
        .find((entry: any) => entry.IndexNumber === descriptor.s);

      if (!season) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }
      await withSeasonAnimeIds(meta, [season]);

      const seasonConfig = await loadConfig(req);
      if (seasonConfig) {
        await applyWatchedState([season], await watchedSnapshot(userUUID, seasonConfig), userUUID, profileKey(seasonConfig), seasonConfig, {
          seriesVideos: seriesVideosOf(meta),
        });
      }

      res.json(season);
      return;
    }

    if (descriptor.k === 'movie' || descriptor.k === 'series') {
      const stremioType = descriptor.k === 'movie' ? 'movie' : 'series';
      const meta = await fetchMeta(userUUID, stremioType, descriptor.i);
      if (!meta) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }
      const item = metaToBaseItem(meta, descriptor.t, serverIdFor(userUUID), null);
      if (!keepsUnderProfileCap(await loadConfig(req))(item)) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }

      // A meta can resolve to another id than the one it was opened by; the client keys on the one it asked for.
      const requestedId = normaliseJellyfinId(String(req.params.itemId));
      if (item.Id !== requestedId) {
        rememberImages(serverIdFor(userUUID), requestedId, {
          primary: meta.poster || undefined,
          backdrop: meta.background || undefined,
          logo: meta.logo || undefined,
          thumb: meta.landscapePoster || undefined,
        });
        item.Id = requestedId;
        item.Etag = requestedId;
        item.UserData = { ...item.UserData, Key: requestedId, ItemId: requestedId };
      }

      if (descriptor.k === 'movie' && item.Type === 'Movie') {
        await attachSourcesInTime(req, item, descriptor, String(req.params.itemId));
      }

      if (descriptor.k === 'series') {
        const seasons = buildSeasons(meta, descriptor.t, item.Id, serverIdFor(userUUID));
        item.ChildCount = seasons.length;
        item.RecursiveItemCount = (Array.isArray(meta.videos) ? meta.videos : []).length;
      }

      const itemConfig = await loadConfig(req);
      if (itemConfig && !req.params.skipWatched) {
        await applyWatchedState([item], await watchedSnapshot(userUUID, itemConfig), userUUID, profileKey(itemConfig), itemConfig);
      }

      res.json(item);
      return;
    }

    if (descriptor.k === 'collection' || descriptor.k === 'boxset') {
      const config = await loadConfig(req);
      const collection = config ? collectionById(config, descriptor.c) : null;
      const sets = collection ? await boxSetsDeep(userUUID, config, serverIdFor(userUUID), collection) : [];
      const item = descriptor.k === 'collection'
        ? (collection && sets.length ? collectionView(serverIdFor(userUUID), collection, sets.filter((set: any) => set.ParentId === normaliseJellyfinId(String(req.params.itemId))).length) : null)
        : sets.find((set: any) => set.Id === normaliseJellyfinId(String(req.params.itemId))) ?? null;
      if (!item) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }
      res.json(item);
      return;
    }

    if (descriptor.k === 'view') {
      const config = await loadConfig(req);
      const catalog = config
        ? await findCatalogByViewId(userUUID, config, descriptor.t, descriptor.c)
        : null;
      if (!catalog) {
        res.status(404).json({ Message: 'Item not found' });
        return;
      }
      res.json(catalogView(catalog, serverIdFor(userUUID), rowFor(config, catalog)));
      return;
    }

    res.status(404).json({ Message: 'Item not found' });
  }
  // Ahead of the stubs, which answer /Playlists with an empty list.
  registerPlaylistRoutes(router, playlistDeps);
  router.get(['/Items/Root', '/Users/:userId/Items/Root'], (req: any, res: any) => {
    res.json(rootFolder(rootFolderId(req.params.userUUID), serverIdFor(req.params.userUUID)));
  });
  registerSyncPlay(router, syncPlay);
  startSweep(syncPlay);
  registerLiveTv(router, liveTv);
  // Ahead of the item route, which would take /Items/Suggestions for an item id.
  registerStubs(router);
  router.get(['/Items/:itemId', '/Users/:userId/Items/:itemId'], singleItemHandler);

  const param = (source: any, name: string): any => {
    if (!source || typeof source !== 'object') return undefined;
    const key = Object.keys(source).find((k) => k.toLowerCase() === name.toLowerCase());
    return key === undefined ? undefined : source[key];
  };
  const list = (value: unknown): string[] =>
    (Array.isArray(value) ? value : String(value ?? '').split(',')).map((v) => String(v).trim()).filter(Boolean);
  const ticks = (value: unknown): number | undefined => {
    const n = Number(value);
    return value !== undefined && value !== '' && Number.isFinite(n) ? n : undefined;
  };

  const controlledScopes = async (req: any, userUUID: string): Promise<Array<{ key: string; profile: Profile; config: any }>> => {
    const stored = await database.getUserConfig(userUUID);
    const config = await loadConfig(req);
    const own = { key: profileKey(config), profile: sessionProfile(req, stored), config };
    if (req.jellyfin?.profileId || !stored) return [own];
    const scopes = [own];
    const keys = new Set([own.key]);
    for (const entry of listProfiles(stored, userUUID)) {
      if (!entry.id) continue;
      const scoped = scopeConfigToProfile({ ...stored }, userUUID, entry.id);
      scoped.userUUID = userUUID;
      const key = profileKey(scoped);
      if (keys.has(key)) continue;
      keys.add(key);
      scopes.push({ key, profile: entry, config: scoped });
    }
    return scopes;
  };

  const channelFor = (req: any): ChannelLookup => async (descriptor) => {
    const answer = await liveItem(req, liveTv, descriptor);
    return answer?.status === 200 ? answer.body : null;
  };

  const sessionsFor = async (req: any): Promise<any[]> => {
    const userUUID = req.params.userUUID;
    const serverId = serverIdFor(userUUID);
    const own = clientInfo(req);
    const scopes = await controlledScopes(req, userUUID);
    const channel = channelFor(req);
    const sessions: any[] = [];
    let ownListed = false;
    for (const [index, scope] of scopes.entries()) {
      const devices = await liveDevices(userUUID, scope.key);
      if (index === 0) ownListed = devices.some((device) => device.deviceId === own.deviceId);
      const listed = devices.map((device) => sessionInfo(scope.profile.userId, serverId, scope.profile.name, device, device));
      if (scope.config) await withNowPlaying(userUUID, scope.config, serverId, listed, channel);
      sessions.push(...listed);
    }
    if (!param(req.query, 'ControllableByUserId') && !ownListed) {
      const mine = [sessionInfo(scopes[0].profile.userId, serverId, scopes[0].profile.name, own)];
      if (scopes[0].config) await withNowPlaying(userUUID, scopes[0].config, serverId, mine, channel);
      sessions.unshift(...mine);
    }
    const deviceId = param(req.query, 'DeviceId');
    return deviceId ? sessions.filter((session) => session.DeviceId === String(deviceId)) : sessions;
  };

  router.get('/Sessions', async (req: any, res: any) => {
    res.json(await sessionsFor(req));
  });

  // The same list, for a client that follows it over its socket.
  provideSessions((userUUID, profileId, headers) =>
    sessionsFor({ params: { userUUID }, jellyfin: { userUUID, profileId }, query: {}, headers, get: (name: string) => headers[name.toLowerCase()] })
  );

  router.post(['/Sessions/Capabilities', '/Sessions/Capabilities/Full'], async (req: any, res: any) => {
    res.status(204).end();
    const own = clientInfo(req);
    if (own.deviceId === 'unknown') return;
    const source = req.body && typeof req.body === 'object' && Object.keys(req.body).length ? req.body : req.query;
    try {
      await saveCapabilities(req.params.userUUID, profileKey(await loadConfig(req)), own.deviceId, {
        client: own.client,
        device: own.device,
        version: own.version,
        playableMediaTypes: param(source, 'PlayableMediaTypes') === undefined ? undefined : list(param(source, 'PlayableMediaTypes')),
        supportedCommands: list(param(source, 'SupportedCommands')),
        supportsMediaControl: param(source, 'SupportsMediaControl') === undefined ? undefined : String(param(source, 'SupportsMediaControl')).toLowerCase() === 'true',
      });
    } catch (error: any) {
      logger.debug(`Capabilities save failed: ${error?.message || error}`);
    }
  });

  const toSession = async (req: any, res: any, MessageType: string, data: (controllingUserId: string) => any) => {
    const userUUID = req.params.userUUID;
    const scopes = await controlledScopes(req, userUUID);
    const controller = scopes[0].profile.userId;
    for (const scope of scopes) {
      const device = (await liveDevices(userUUID, scope.key)).find((d) => `${scope.profile.userId}-${d.deviceId}` === req.params.sessionId);
      if (device && (await sendToDevice(userUUID, scope.key, device.deviceId, MessageType, data(controller)))) {
        res.status(204).end();
        return;
      }
    }
    res.status(404).json({ error: 'No such session' });
  };

  router.post('/Sessions/:sessionId/Playing', (req: any, res: any) =>
    toSession(req, res, 'Play', (ControllingUserId) => {
      const optional: Record<string, unknown> = {
        StartPositionTicks: ticks(param(req.query, 'startPositionTicks')),
        MediaSourceId: param(req.query, 'mediaSourceId'),
        AudioStreamIndex: ticks(param(req.query, 'audioStreamIndex')),
        SubtitleStreamIndex: ticks(param(req.query, 'subtitleStreamIndex')),
        StartIndex: ticks(param(req.query, 'startIndex')),
      };
      return {
        ItemIds: list(param(req.query, 'itemIds')),
        PlayCommand: String(param(req.query, 'playCommand') ?? 'PlayNow'),
        ControllingUserId,
        ...Object.fromEntries(Object.entries(optional).filter(([, value]) => value !== undefined)),
      };
    })
  );

  router.post('/Sessions/:sessionId/Playing/:command', (req: any, res: any) =>
    toSession(req, res, 'Playstate', (ControllingUserId) => {
      const seek = ticks(param(req.query, 'seekPositionTicks'));
      return { Command: req.params.command, ControllingUserId, ...(seek === undefined ? {} : { SeekPositionTicks: seek }) };
    })
  );

  router.post('/Sessions/:sessionId/Viewing', (req: any, res: any) =>
    toSession(req, res, 'GeneralCommand', (ControllingUserId) => ({
      Name: 'DisplayContent',
      ControllingUserId,
      Arguments: {
        ItemId: String(param(req.query, 'itemId') ?? ''),
        ItemName: String(param(req.query, 'itemName') ?? ''),
        ItemType: String(param(req.query, 'itemType') ?? ''),
      },
    }))
  );

  router.post('/Sessions/:sessionId/Command', (req: any, res: any) =>
    toSession(req, res, 'GeneralCommand', (ControllingUserId) => ({
      Name: String(param(req.body, 'Name') ?? ''),
      ControllingUserId,
      Arguments: param(req.body, 'Arguments') ?? {},
    }))
  );

  router.post('/Sessions/:sessionId/Command/:command', (req: any, res: any) =>
    toSession(req, res, 'GeneralCommand', (ControllingUserId) => ({ Name: req.params.command, ControllingUserId, Arguments: {} }))
  );

  // Home rows, sort choices and the like live here per user and client.
  const prefsClient = (req: any): string => String(req.query.client ?? req.query.Client ?? '');
  const prefsScope = async (req: any): Promise<[string, string]> =>
    [req.params.userUUID, settingsProfile(req, await loadConfig(req), req.query.userId ?? req.query.UserId)];

  router.get('/DisplayPreferences/:id', async (req: any, res: any) => {
    const [userUUID, profile] = await prefsScope(req);
    const stored = await database.getPreferences(userUUID, profile, String(req.params.id), prefsClient(req)).catch(() => null);
    res.json({
      SortBy: 'SortName',
      SortOrder: 'Ascending',
      RememberIndexing: false,
      RememberSorting: false,
      PrimaryImageHeight: 250,
      PrimaryImageWidth: 250,
      ScrollDirection: 'Horizontal',
      ShowBackdrop: true,
      ShowSidebar: false,
      Client: prefsClient(req) || 'emby',
      CustomPrefs: {},
      ...(stored || {}),
      Id: req.params.id,
    });
  });

  router.post('/DisplayPreferences/:id', async (req: any, res: any) => {
    const [userUUID, profile] = await prefsScope(req);
    if (refusedEveryones(req, res, profile)) return;
    if (req.body && typeof req.body === 'object') {
      await database.savePreferences(userUUID, profile, String(req.params.id), prefsClient(req), req.body).catch((error: any) =>
        logger.debug(`Preferences save failed: ${error?.message || error}`)
      );
    }
    res.status(204).end();
  });

  router.get('/Localization/Options', (_req: any, res: any) => {
    res.json([{ Name: 'English', Value: 'en-US' }]);
  });

  router.get('/Localization/Cultures', (_req: any, res: any) => {
    res.json(CULTURES);
  });

  router.get(['/Localization/Countries', '/Localization/ParentalRatings'], (_req: any, res: any) => {
    res.json([]);
  });

  // A client reports its own playback to the server it is signed into, which is
  // this one, so the events the hand-off exists to relay arrive here directly.
  // Answering must never block playback, so each is acknowledged and acted on
  // after the response.
  const ack = (res: any) => res.status(204).end();

  const watchingLive = (event: 'start' | 'progress' | 'stop') => liveReportGuard('report', EMPTY_USER_DATA, (req: any) => {
    recordLiveWatching(req, req.body || {}, event).catch((error: any) => logger.debug(`Live report failed: ${error?.message || error}`));
  });
  const stateGuard = liveReportGuard('state', EMPTY_USER_DATA);
  router.post(['/Sessions/Playing', '/PlayingItems/:itemId'], watchingLive('start'), (req: any, res: any) => {
    ack(res);
    recordPlaying(req, req.body).catch((error: any) =>
      logger.debug(`Playing report failed: ${error.message}`)
    );
    const body = req.body || {};
    memberFor(req, syncPlay)
      .then((member) => member && noteGroupPlaying(syncPlay, member, String(body.ItemId ?? req.params.itemId ?? ''), String(body.MediaSourceId ?? '')))
      .catch((error: any) => logger.debug(`SyncPlay release note failed: ${error?.message || error}`));
  });

  router.post(['/Sessions/Playing/Progress', '/PlayingItems/:itemId/Progress'], watchingLive('progress'), (req: any, res: any) => {
    ack(res);
    recordProgress(req, req.body).catch((error: any) =>
      logger.debug(`Progress report failed: ${error.message}`)
    );
  });

  router.post('/Sessions/Playing/Stopped', watchingLive('stop'), (req: any, res: any) => {
    ack(res);
    recordStopped(req, req.body).catch((error: any) =>
      logger.debug(`Stopped report failed: ${error.message}`)
    );
  });

  router.delete('/PlayingItems/:itemId', watchingLive('stop'), (req: any, res: any) => {
    ack(res);
    recordStopped(req, req.body || {}).catch((error: any) =>
      logger.debug(`Stopped report failed: ${error.message}`)
    );
  });

  router.post('/Sessions/Playing/Ping', async (req: any, res: any) => {
    ack(res);
    const userUUID = req.params?.userUUID;
    if (!userUUID || !sessionTouchDue(userUUID)) return;
    touchSessions(userUUID, profileKey(await loadConfig(req))).catch((error: any) =>
      logger.debug(`Ping keepalive failed: ${error?.message || error}`)
    );
  });

  // A client reads the new state back out of the response here rather than
  // trusting a bare acknowledgement, and reports the server as not supporting
  // the operation when the body is empty.
  const playedState = (itemId: string, played: boolean, at: number | null = null): any => {
    const id = normaliseJellyfinId(itemId);
    return {
      ...EMPTY_USER_DATA,
      Key: id,
      ItemId: id,
      Played: played,
      PlayCount: played ? 1 : 0,
      PlaybackPositionTicks: 0,
      PlayedPercentage: played ? 100 : 0,
      LastPlayedDate: played ? new Date(at ?? Date.now()).toISOString() : null,
    };
  };

  // Answered once the table holds the mark: the client reads the item back
  // straight after and would otherwise see the state from before.
  router.post(['/Users/:userId/PlayedItems/:itemId', '/UserPlayedItems/:itemId'], stateGuard, async (req: any, res: any) => {
    // A sync tool sends when the title was watched, so its history keeps that order.
    const at = clientPlayedAt(req.query.DatePlayed ?? req.query.datePlayed);
    await recordPlayed(req, { ItemId: req.params.itemId }, 'jellyfin', at).catch((error: any) =>
      logger.debug(`Played report failed: ${error.message}`)
    );
    res.json(playedState(String(req.params.itemId), true, at));
  });

  router.post('/AIOStreams/PlayedUpTo/:itemId', async (req: any, res: any) => {
    const descriptor = await decodeJellyfinId(String(req.params.itemId));
    if (descriptor?.k !== 'episode') {
      res.status(404).json({ Message: 'Episode not found' });
      return;
    }
    await recordPlayedUpTo(req, String(req.params.itemId)).catch((error: any) =>
      logger.debug(`Played up to report failed: ${error.message}`)
    );
    res.status(204).end();
  });

  router.delete(['/Users/:userId/PlayedItems/:itemId', '/UserPlayedItems/:itemId'], stateGuard, async (req: any, res: any) => {
    await recordUnplayed(req, { ItemId: req.params.itemId }).catch((error: any) =>
      logger.debug(`Unplayed report failed: ${error.message}`)
    );
    res.json(playedState(String(req.params.itemId), false));
  });

  const userDataOf = async (req: any, itemId: string): Promise<any | null> => {
    const captured: any[] = [];
    const forged = Object.create(req, {
      params: { value: { ...req.params, itemId, listed: true }, enumerable: true },
      query: { value: req.query, enumerable: true },
    });
    await singleItemHandler(
      forged,
      { json: (body: any) => captured.push(body), status: () => ({ json: () => undefined, end: () => undefined }) }
    );
    return captured[0]?.UserData ?? null;
  };

  const announceTitle = (req: any, config: any, itemId: string): void => {
    const userUUID = req.params.userUUID;
    const profile = profileKey(config);
    (async () => {
      const { hasListeners, pushUserData } = require('./socket');
      if (!(await hasListeners(userUUID, profile))) return;
      const userData = await userDataOf(req, itemId);
      if (!userData) return;
      const { Likes, ...rest } = userData;
      const id = dashedGuid(normaliseJellyfinId(itemId));
      pushUserData(userUUID, profile, [{ ...rest, ...(Likes === false || !clientHasOwnWatchlist() ? { Likes } : {}), Key: id, ItemId: id }]);
    })().catch((error: any) => logger.debug(`User data push failed for ${itemId}: ${error?.message || error}`));
  };

  router.get(['/UserItems/:itemId/UserData', '/Users/:userId/Items/:itemId/UserData'], async (req: any, res: any) => {
    const userData = await userDataOf(req, String(req.params.itemId));
    if (!userData) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }
    res.json(userData);
  });

  router.post(['/UserItems/:itemId/UserData', '/Users/:userId/Items/:itemId/UserData'], stateGuard, async (req: any, res: any) => {
    try {
      const state = await recordUserData(req, req.body || {});
      if (!state) {
        res.status(400).end();
        return;
      }
      const id = normaliseJellyfinId(String(req.params.itemId));
      res.json({
        ...playedState(id, state.played, state.at ?? null),
        ...(!state.played && state.at ? { LastPlayedDate: new Date(state.at).toISOString() } : {}),
        PlaybackPositionTicks: Math.round(state.positionMs * 10000),
        PlayedPercentage: state.played ? 100 : 0,
        ...(state.rating !== undefined ? { Rating: state.rating } : {}),
      });
    } catch (error: any) {
      logger.debug(`User data update failed: ${error.message}`);
      res.status(500).end();
    }
  });

  const favouriteHandler = (listed: boolean) => async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const itemId = String(req.params.itemId);
    const config = await loadConfig(req);
    const decoded: any = await decodeLiveId(itemId);
    const live = await liveFavourite(req, liveTv, decoded, listed);
    if (live) {
      res.status(live.status).json(live.body);
      return;
    }
    const descriptor: Descriptor | null = decoded;
    if (!config || !descriptor) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }
    const changed = await setWatchlisted(userUUID, config, descriptor, listed);
    res.json({ ...EMPTY_USER_DATA, Key: itemId, ItemId: itemId, IsFavorite: changed && listed });
    if (changed) announceTitle(req, config, itemId);
  };
  const ratingHandler = (clear: boolean) => async (req: any, res: any) => {
    const userUUID = req.params.userUUID;
    const itemId = String(req.params.itemId);
    const config = await loadConfig(req);
    const descriptor = await decodeJellyfinId(itemId);
    if (!config || !descriptor) {
      res.status(404).json({ Message: 'Item not found' });
      return;
    }
    const asked = String(req.query.likes ?? req.query.Likes ?? '').toLowerCase();
    const likes = clear ? null : asked === 'true' ? true : asked === 'false' ? false : null;
    const { rateSeries } = require('./dropped');
    const undropped = await rateSeries(userUUID, config, descriptor, likes).catch((error: any) => {
      logger.warn(`Rating failed for ${itemId}: ${error?.message || error}`);
      return false;
    });
    if (clear && (await userDataOf(req, itemId).catch(() => null))?.Rating != null) {
      const { rateItem } = require('./ratings');
      await rateItem(userUUID, config, descriptor, null).catch((error: any) =>
        logger.warn(`Clearing the rating failed for ${itemId}: ${error?.message || error}`)
      );
    }
    // A like puts the title on the watchlist and a cleared rating takes it off, for a
    // client that keeps one; a dislike stays a drop, and clearing one only undrops.
    if (clientHasOwnWatchlist() && likes !== false && !(likes === null && undropped)) {
      await setWatchlisted(userUUID, config, descriptor, likes === true).catch((error: any) =>
        logger.warn(`Watchlist change failed for ${itemId}: ${error?.message || error}`)
      );
    }
    res.json({ ...EMPTY_USER_DATA, Key: itemId, ItemId: itemId, Likes: likes });
    announceTitle(req, config, itemId);
  };

  router.post(['/UserItems/:itemId/Rating', '/Users/:userId/Items/:itemId/Rating'], stateGuard, ratingHandler(false));
  router.delete(['/UserItems/:itemId/Rating', '/Users/:userId/Items/:itemId/Rating'], stateGuard, ratingHandler(true));

  router.post(['/Users/:userId/FavoriteItems/:itemId', '/UserFavoriteItems/:itemId'], favouriteHandler(true));
  router.delete(['/Users/:userId/FavoriteItems/:itemId', '/UserFavoriteItems/:itemId'], favouriteHandler(false));

  router.use((req: any, res: any) => {
    logger.debug(`Unsupported endpoint: ${req.method} ${req.path}`);
    res.status(404).json({ Message: `Unsupported Jellyfin endpoint: ${req.method} ${req.path}` });
  });

  return router;
}

export function register(addon: any, options: { loginRateLimit?: any; enabled?: () => boolean } = {}): void {
  const enabled = options.enabled || (() => false);

  const gate = (req: any, res: any, next: any) => {
    if (!enabled()) {
      res.status(404).json({ Message: 'Jellyfin API is disabled' });
      return;
    }
    next();
  };

  addon.use('/jellyfin/:userUUID', gate, createJellyfinRouter({ loginRateLimit: options.loginRateLimit }));

  // Approved from the configuration page, by session or configuration password.
  const approveRateLimit = options.loginRateLimit || ((_req: any, _res: any, next: any) => next());
  addon.post('/api/jellyfin/:userUUID/quick-connect/approve', gate, approveRateLimit, async (req: any, res: any) => {
    const userUUID = String(req.params.userUUID);
    const password = req.body?.password;

    const owns = await require('../configAccess').holdsConfig(req, userUUID);
    const verified = !owns && password ? await database.verifyUserAndGetConfig(userUUID, String(password)) : null;
    if (!owns && !verified) {
      res.status(401).json({ error: 'Sign in or enter the configuration password to approve a device' });
      return;
    }

    const config = verified ?? (await database.getUserConfig(userUUID).catch(() => null));
    const profile = profileById(config, userUUID, typeof req.body?.profile === 'string' ? req.body.profile : null);
    if (!profile) {
      res.status(404).json({ error: 'Save the configuration first, so this user exists on the server' });
      return;
    }
    const request = await authorizeQuickConnect(userUUID, String(req.body?.code ?? ''), profile.id);
    if (!request) {
      res.status(404).json({ error: 'No device is waiting with that code. Codes expire after a few minutes.' });
      return;
    }

    res.json({ approved: true, device: request.deviceName, app: request.appName, profile: profile.name });
  });

  const answered = (work: (req: any) => Promise<{ status: number; body: any }>) => async (req: any, res: any) => {
    try {
      const { status, body } = await work(req);
      res.setHeader('Cache-Control', 'no-store');
      res.status(status).json(body);
    } catch (error: any) {
      logger.error(`Own sign-in request failed: ${error?.message || error}`);
      res.status(500).json({ error: 'That did not work. Try again in a moment.' });
    }
  };

  // Each person's own sign-in, managed by whoever holds the configuration.
  const held = (work: (userUUID: string, config: any, person: unknown) => Promise<{ status: number; body: any }>) => answered(async (req) => {
    const userUUID = String(req.params.userUUID);
    const access = await require('../configAccess').resolveConfigAccess(req, userUUID, typeof req.body?.password === 'string' ? req.body.password : null);
    return access ? work(userUUID, access.config, req.body?.person) : { status: 401, body: { error: 'Sign in or enter the configuration password to manage sign-ins' } };
  });
  addon.post('/api/jellyfin/:userUUID/sign-ins', gate, approveRateLimit, held(async (userUUID) => ({ status: 200, body: await ownSignIns(userUUID) })));
  addon.post('/api/jellyfin/:userUUID/sign-ins/invite', gate, approveRateLimit, held(invitePerson));
  addon.post('/api/jellyfin/:userUUID/sign-ins/cancel', gate, approveRateLimit, held((userUUID, _config, person) => cancelInvite(userUUID, person)));
  addon.post('/api/jellyfin/:userUUID/sign-ins/remove', gate, approveRateLimit, held((userUUID, _config, person) => removeOwnSignIn(userUUID, person)));

  addon.post('/api/jellyfin/:userUUID/theme-index', gate, ownPageAddressLimit, answered(async (req) => {
    const access = await require('../configAccess').resolveConfigAccess(req, String(req.params.userUUID), typeof req.body?.password === 'string' ? req.body.password : null);
    return access ? { status: 200, body: await checkIndex(req.body?.url) } : { status: 401, body: { error: 'Sign in or enter the configuration password to check this link' } };
  }));

  // The person's side, opened by the link's secret or their own password.
  addon.post('/api/join/:slug/open', gate, ownPageAddressLimit, answered((req) => openJoin(req.params.slug, req.body, clientAddress(req))));
  addon.post('/api/join/:slug/password', gate, ownPageAddressLimit, answered((req) => choosePassword(req.params.slug, req.body)));
  addon.post('/api/join/:slug/approve', gate, ownPageAddressLimit, answered((req) => approveOwnDevice(req.params.slug, req.body, clientAddress(req))));

  addon.post('/api/jellyfin/:userUUID/played-thresholds', gate, approveRateLimit, async (req: any, res: any) => {
    const userUUID = String(req.params.userUUID);
    const password = req.body?.password;

    const owns = await require('../configAccess').holdsConfig(req, userUUID);
    const verified = !owns && password ? await database.verifyUserAndGetConfig(userUUID, String(password)) : null;
    if (!owns && !verified) {
      res.status(401).json({ error: 'Sign in or enter the configuration password to read the watched points' });
      return;
    }

    const config = verified ?? (await database.getUserConfig(userUUID).catch(() => null));
    const { serverPlayedThreshold, storedPlayedThreshold } = require('./playstate');
    const profiles = await Promise.all(listProfiles(config, userUUID).map(async (profile) => ({
      profile: profile.id,
      percent: await storedPlayedThreshold(userUUID, profile.id),
    })));
    res.json({ serverDefault: serverPlayedThreshold(), profiles });
  });

  addon.post('/api/jellyfin/:userUUID/played-threshold', gate, approveRateLimit, async (req: any, res: any) => {
    const userUUID = String(req.params.userUUID);
    const password = req.body?.password;

    const owns = await require('../configAccess').holdsConfig(req, userUUID);
    const verified = !owns && password ? await database.verifyUserAndGetConfig(userUUID, String(password)) : null;
    if (!owns && !verified) {
      res.status(401).json({ error: 'Sign in or enter the configuration password to change the watched point' });
      return;
    }

    const { savePlayedThreshold, validPlayedThreshold } = require('./playstate');
    const requested = req.body?.percent ?? null;
    const percent = requested === null ? null : validPlayedThreshold(requested);
    if (requested !== null && percent === null) {
      res.status(400).json({ error: 'The watched point is a percentage from 50 to 100' });
      return;
    }
    const config = verified ?? (await database.getUserConfig(userUUID).catch(() => null));
    const wanted = typeof req.body?.profile === 'string' && req.body.profile ? req.body.profile : null;
    const profile = profileById(config, userUUID, wanted);
    if (!profile) {
      res.status(404).json({ error: 'Save the configuration first, so this user exists on the server' });
      return;
    }
    await savePlayedThreshold(userUUID, profile.id, percent);
    res.json({ profile: profile.id, percent });
  });

  addon.post('/api/jellyfin/:userUUID/forget-imported', gate, approveRateLimit, async (req: any, res: any) => {
    const userUUID = String(req.params.userUUID);
    const password = req.body?.password;

    const owns = await require('../configAccess').holdsConfig(req, userUUID);
    const verified = !owns && password ? await database.verifyUserAndGetConfig(userUUID, String(password)) : null;
    if (!owns && !verified) {
      res.status(401).json({ error: 'Sign in or enter the configuration password to forget imported history' });
      return;
    }

    const config = verified ?? (await database.getUserConfig(userUUID).catch(() => null));
    const requested = typeof req.body?.profile === 'string' && req.body.profile ? req.body.profile : null;
    if (!profileById(config, userUUID, requested)) {
      res.status(404).json({ error: 'Save the configuration first, so this user exists on the server' });
      return;
    }
    const scoped = scopeConfigToProfile(config, userUUID, requested);
    const { forgetImported } = require('./playstateSync');
    const removed = await forgetImported(userUUID, profileKey(scoped));
    res.json({ removed });
  });

  addon.post('/api/jellyfin/:userUUID/import-watchlist', gate, approveRateLimit, async (req: any, res: any) => {
    const userUUID = String(req.params.userUUID);
    const password = req.body?.password;

    const owns = await require('../configAccess').holdsConfig(req, userUUID);
    const verified = !owns && password ? await database.verifyUserAndGetConfig(userUUID, String(password)) : null;
    if (!owns && !verified) {
      res.status(401).json({ error: 'Sign in or enter the configuration password to import a watchlist' });
      return;
    }

    const { WATCHLIST_SERVICES } = require('./watchlistSources');
    const services = (Array.isArray(req.body?.services) ? req.body.services : []).map(String).filter((service: string) => WATCHLIST_SERVICES.includes(service));
    if (!services.length) {
      res.status(400).json({ error: 'Pick a service to import from' });
      return;
    }
    const config = verified ?? (await database.getUserConfig(userUUID).catch(() => null));
    const requested = typeof req.body?.profile === 'string' && req.body.profile ? req.body.profile : null;
    if (!profileById(config, userUUID, requested)) {
      res.status(404).json({ error: 'Save the configuration first, so this user exists on the server' });
      return;
    }
    const scoped = scopeConfigToProfile(config, userUUID, requested);
    const { importWatchlist } = require('./watchlist');
    const result = await importWatchlist(userUUID, scoped, services);
    if (!result) {
      res.status(409).json({ error: 'That service is not connected in the saved configuration. Save first, then import.' });
      return;
    }
    res.json(result);
  });
}

export { readToken };
