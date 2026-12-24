// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import redis from '../redisClient';
import { introClips, pickIntros, versionFormats, type IntroClip } from '../collectionBuilder/introFormats';
import { introClipOf, introIdOf, normaliseJellyfinId } from './idsCodec';
import { issuePlaySession } from './playSessions';

const logger = consola.withTag('Jellyfin-Intros');

export interface FilmVersion {
  source: any;
  visualTags: string[];
}

export interface IntroDeps {
  loadConfig(req: any): Promise<any>;
  /** Whether the item is a film this person may play now. */
  isPlayableFilm(req: any, itemId: string): Promise<boolean>;
  /** The film's versions in the order PlaybackInfo offers them, the default first, each with its release's tags. */
  filmVersions(req: any, itemId: string): Promise<FilmVersion[]>;
  serverIdFor(userUUID: string): string;
}

const setting = (key: string): string => String(require('../settingsService').getSetting(key) ?? '').trim().toLowerCase();

export const introsOn = (): boolean => setting('JELLYFIN_INTROS') !== 'false';

const waitMs = (): number => envInt('JELLYFIN_INTROS_WAIT_MS', 1500, 0);
const maxClips = (): number => envInt('JELLYFIN_INTROS_MAX_CLIPS', 30, 1);
const versionTtlSeconds = (): number => envInt('JELLYFIN_INTRO_VERSION_TTL_SECONDS', 900, 60);

const EMPTY = { Items: [] as unknown[], TotalRecordCount: 0, StartIndex: 0 };

// The version an app last asked PlaybackInfo for, per person and film.
const chosenVersions = new LRUCache<string, string>({ max: 10000 });
const versionKey = (req: any, itemId: string): string =>
  `${req.params?.userUUID ?? ''}:${req.jellyfin?.profileId ?? ''}:${normaliseJellyfinId(itemId)}`;

/** Remembers the version named in a film's PlaybackInfo, or forgets it when the request named none. */
export function noteFilmVersion(req: any, itemId: string, sourceId: string | null): void {
  const key = versionKey(req, itemId);
  if (!sourceId) {
    if (!chosenVersions.has(key)) return;
    chosenVersions.delete(key);
    if (redis) redis.del(`jf:introver:${key}`).catch(() => undefined);
    return;
  }
  const id = normaliseJellyfinId(sourceId);
  chosenVersions.set(key, id, { ttl: versionTtlSeconds() * 1000 });
  if (redis) redis.set(`jf:introver:${key}`, id, 'EX', versionTtlSeconds()).catch(() => undefined);
}

async function recallFilmVersion(req: any, itemId: string): Promise<string | null> {
  const key = versionKey(req, itemId);
  const local = chosenVersions.get(key);
  if (local) return local;
  if (!redis) return null;
  try {
    return (await redis.get(`jf:introver:${key}`)) ?? null;
  } catch {
    return null;
  }
}

const queryString = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

const TIMED_OUT = Symbol('timed out');

function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function containerOf(url: string): string | undefined {
  const ext = /\.([a-z0-9]{2,4})$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase();
  if (!ext) return undefined;
  return ext === 'm3u8' ? 'hls' : ext;
}

function introSource(clip: IntroClip, id: string): any {
  return {
    Protocol: 'Http',
    Id: id,
    Path: clip.url,
    Type: 'Default',
    Container: containerOf(clip.url),
    Name: clip.name || 'Intro',
    IsRemote: true,
    ETag: id,
    ReadAtNativeFramerate: false,
    IgnoreDts: false,
    IgnoreIndex: false,
    GenPtsInput: false,
    SupportsTranscoding: false,
    SupportsDirectStream: true,
    SupportsDirectPlay: true,
    IsInfiniteStream: false,
    RequiresOpening: false,
    RequiresClosing: false,
    RequiresLooping: false,
    SupportsProbing: true,
    VideoType: 'VideoFile',
    MediaStreams: [],
    MediaAttachments: [],
    Formats: [],
    RequiredHttpHeaders: {},
    HasSegments: false,
  };
}

function introItem(clip: IntroClip, serverId: string): any {
  const id = introIdOf(clip.id) as string;
  return {
    Name: clip.name || 'Intro',
    ServerId: serverId,
    Id: id,
    Etag: id,
    Type: 'Video',
    MediaType: 'Video',
    IsFolder: false,
    LocationType: 'Remote',
    VideoType: 'VideoFile',
    CanDelete: false,
    CanDownload: false,
    ImageTags: {},
    BackdropImageTags: [],
    MediaSources: [introSource(clip, id)],
    UserData: { PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, Played: false, Key: id, ItemId: id },
  };
}

async function clipsOf(deps: IntroDeps, req: any): Promise<IntroClip[]> {
  const config = await deps.loadConfig(req).catch(() => null);
  return introClips(config?.jellyfinIntros, maxClips());
}

/** The clip an intro id names in this configuration: undefined for any other id, null for a clip it no longer has. */
async function clipFor(deps: IntroDeps, req: any): Promise<IntroClip | null | undefined> {
  const clipId = introClipOf(req.params?.itemId);
  if (!clipId) return undefined;
  if (!introsOn()) return null;
  return (await clipsOf(deps, req)).find((c) => c.id === clipId) ?? null;
}

export function registerIntros(router: any, deps: IntroDeps): void {
  router.get(['/Items/:itemId/Intros', '/Users/:userId/Items/:itemId/Intros'], async (req: any, res: any) => {
    if (!introsOn()) return res.json(EMPTY);
    const clips = await clipsOf(deps, req);
    const itemId = String(req.params.itemId);
    if (!clips.length || !(await deps.isPlayableFilm(req, itemId).catch(() => false))) return res.json(EMPTY);

    const [versions, remembered] = await Promise.all([
      within(deps.filmVersions(req, itemId).catch(() => [] as FilmVersion[]), waitMs()),
      recallFilmVersion(req, itemId),
    ]);
    const list = versions === TIMED_OUT ? [] : versions;
    // The version the app names on this request, then the one its PlaybackInfo named, then the default.
    const named = queryString(req.query?.mediaSourceId ?? req.query?.MediaSourceId);
    const versionOf = (id: string | null | undefined) =>
      id ? list.find(({ source }) => normaliseJellyfinId(String(source?.Id ?? '')) === normaliseJellyfinId(id)) : undefined;
    const version = versionOf(named) || versionOf(remembered) || list[0];
    const formats = version ? versionFormats(version.source, version.visualTags) : null;
    const limit = Number.parseInt(queryString(req.query?.limit ?? req.query?.Limit) ?? '', 10);
    const picked = pickIntros(clips, formats).slice(0, limit > 0 ? limit : undefined);
    logger.debug(`Intros for ${itemId}: ${picked.map((c) => c.name || c.id).join(', ') || 'none'}${
      versions === TIMED_OUT ? ' (versions not ready)' : formats ? ` for ${[...formats.picture, formats.sound, formats.channels].filter(Boolean).join(' ')}` : ''}`);
    const serverId = deps.serverIdFor(req.params.userUUID);
    res.json({ Items: picked.map((clip) => introItem(clip, serverId)), TotalRecordCount: picked.length, StartIndex: 0 });
  });

  const answer = (send: (req: any, res: any, clip: IntroClip) => void) => async (req: any, res: any, next: any) => {
    const clip = await clipFor(deps, req);
    if (clip === undefined) return next();
    if (clip === null) return res.status(404).json({ Message: 'Item not found' });
    send(req, res, clip);
  };

  router.get(['/Items/:itemId', '/Users/:userId/Items/:itemId'], answer((req, res, clip) => {
    res.json(introItem(clip, deps.serverIdFor(req.params.userUUID)));
  }));

  const playback = answer((req, res, clip) => {
    const id = introIdOf(clip.id) as string;
    res.json({ MediaSources: [introSource(clip, id)], PlaySessionId: issuePlaySession(req, id) });
  });
  router.get('/Items/:itemId/PlaybackInfo', playback);
  router.post('/Items/:itemId/PlaybackInfo', playback);

  router.get(
    ['/Videos/:itemId/stream', '/Videos/:itemId/stream.:ext', '/Videos/:itemId/stream/:filename', '/Videos/:itemId/original', '/Videos/:itemId/original.:ext'],
    answer((_req, res, clip) => res.redirect(302, clip.url))
  );
}
