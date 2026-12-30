// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { request } from 'undici';
import { envInt } from '../../utils/envNumber';
import { httpPost } from '../../utils/httpClient';
import { addonFetch, addonFetchMaxBytes } from '../../utils/outboundGuard';
import { isAnimeId } from './canonicalIds';
import { parseStremioId, themeIdOf, themeOf, type ThemeRef } from './idsCodec';
import { issuePlaySession } from './playSessions';
import { themeIndex } from './themeIndex';

const logger = consola.withTag('Jellyfin');

const { cacheWrapGlobal, classifyResultAllowEmpty } = require('../getCache');
const buildInfo = require('../buildInfo');

export interface ThemeSong {
  name: string;
  url: string;
  mimeType: string;
  size: number | null;
  /** What the file is, when its address may not say. */
  container?: string;
  /** Whether its address comes from a file someone supplied, so it is fetched with care. */
  supplied?: boolean;
}

/** Where theme songs come from: how a title is named there, and the song it has for that name. */
export interface ThemeSource {
  sites: Array<ThemeRef['site']>;
  refFor(descriptor: any, config: any): Promise<ThemeRef | null>;
  songFor(ref: ThemeRef, config: any): Promise<ThemeSong | null>;
}

const THEME_QUERY = `query ($site: ResourceSite!, $id: [Int!]) {
  filterAnimeByExternalSite(site: $site, id: $id) {
    themes {
      type
      sequence
      group { slug }
      song { title { romaji } }
      entries {
        version
        nsfw
        spoiler
        videos { nodes { nc overlap audio { link mimetype size } } }
      }
    }
  }
}`;

const SITES: Partial<Record<ThemeRef['site'], string>> = { mal: 'MAL', anilist: 'ANILIST' };

const animeThemesUrl = () => (process.env.ANIMETHEMES_BASE_URL?.trim() || 'https://rs.animethemes.moe/graphql').replace(/\/+$/, '');

/** The first opening, or the first ending of a title without one, from the cleanest cut there is of it. */
function pickTheme(themes: any[]): ThemeSong | null {
  const cuts = themes
    .filter((theme) => theme?.type === 'OP' || theme?.type === 'ED')
    .flatMap((theme) => (theme.entries ?? [])
      .filter((entry: any) => !entry?.nsfw && !entry?.spoiler)
      .flatMap((entry: any) => (entry.videos?.nodes ?? [])
        .filter((video: any) => /^https:\/\//.test(String(video?.audio?.link ?? '')))
        .map((video: any) => ({ theme, entry, video }))));
  // A group holds a dub's or a rebroadcast's own version. Another scene's sound runs over a cut with an overlap.
  const order = ({ theme, entry, video }: any) =>
    [theme.type === 'OP' ? 0 : 1, theme.group ? 1 : 0, theme.sequence ?? 1, entry.version ?? 1, video.overlap === 'NONE' ? 0 : 1, video.nc ? 0 : 1];
  const [best] = cuts.sort((a, b) => {
    const [x, y] = [order(a), order(b)];
    const at = x.findIndex((value, i) => value !== y[i]);
    return at < 0 ? 0 : x[at] - y[at];
  });
  if (!best) return null;
  const { link, mimetype, size } = best.video.audio;
  return { name: best.theme.song?.title?.romaji || 'Theme Song', url: link, mimeType: mimetype || 'audio/ogg', size: Number(size) || null };
}

const animeThemes: ThemeSource = {
  sites: ['mal', 'anilist'],

  // A season is its own entry there, found through its first episode; a show is its first season.
  async refFor(descriptor, config) {
    const { videoIdAliases } = require('./aliases');
    const { stremioIdFor } = require('./ids');
    const idMapper: any = require('../id-mapper');
    const id = descriptor.k === 'movie'
      ? descriptor.i
      : stremioIdFor({ k: 'episode', t: descriptor.t, i: descriptor.i, s: isAnimeId(descriptor.i) ? null : descriptor.s ?? 1, e: 1 });
    if (!id) return null;
    const spellings: any[] = [id, ...(await videoIdAliases(id, config).catch(() => [] as string[]))].map((spelling: string) => parseStremioId(spelling)).filter(Boolean);
    const numberOf = (type: string): number => Number(spellings.find((s) => s.idType === type)?.base.split(':')[1]);
    const entry = numberOf('kitsu') ? idMapper.getMappingByKitsuId(numberOf('kitsu')) : numberOf('anidb') ? idMapper.getMappingByAnidbId(numberOf('anidb')) : null;
    const malId = numberOf('mal') || Number(entry?.mal_id);
    if (malId > 0) return { site: 'mal', id: malId };
    const anilistId = numberOf('anilist') || Number(entry?.anilist_id);
    return anilistId > 0 ? { site: 'anilist', id: anilistId } : null;
  },

  async songFor(ref) {
    const held = await cacheWrapGlobal(`animethemes:${ref.site}:${ref.id}`, async () => {
      const response = await httpPost(animeThemesUrl(), { query: THEME_QUERY, variables: { site: SITES[ref.site], id: [ref.id] } }, {
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        timeout: envInt('ANIMETHEMES_TIMEOUT_MS', 5000, 500),
      });
      // Its answers are typed application/graphql-response+json, which httpPost hands over unparsed.
      const answer = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      const found = answer?.data?.filterAnimeByExternalSite;
      if (!Array.isArray(found)) throw new Error(answer?.errors?.[0]?.message || 'AnimeThemes gave no answer');
      return { song: pickTheme(found.flatMap((anime: any) => anime?.themes ?? [])) };
    }, envInt('JELLYFIN_THEME_SONGS_TTL', 7 * 24 * 60 * 60, 60), { resultClassifier: classifyResultAllowEmpty });
    return held?.song ?? null;
  },
};

/** In the order they are asked. */
const sourcesOf = (config: any): ThemeSource[] => [
  ...(config?.jellyfinThemeSongs === 'animethemes' ? [animeThemes] : []),
  ...(config?.jellyfinThemeSongsIndex ? [themeIndex] : []),
];

export interface ThemeDeps {
  loadConfig(req: any): Promise<any>;
  /** The title an item id names, or null for one this person may not see. */
  titleOf(req: any, itemId: string): Promise<any | null>;
  serverIdFor(userUUID: string): string;
}

/** Whether this server passes songs on itself, for apps the source does not answer, rather than sending apps to the source. */
const throughServer = (): boolean => require('../settingsService').getSetting('JELLYFIN_THEME_SONGS_THROUGH_SERVER') === 'true';

const containerOf = (song: ThemeSong): string => song.container ?? /\.([a-z0-9]{2,4})$/i.exec(new URL(song.url).pathname)?.[1]?.toLowerCase() ?? 'ogg';

function themeSource(song: ThemeSong, id: string): any {
  const own = throughServer();
  return {
    Protocol: own ? 'File' : 'Http',
    Id: id,
    Path: own ? decodeURIComponent(new URL(song.url).pathname) : song.url,
    Type: 'Default',
    Container: containerOf(song),
    Name: song.name,
    ...(song.size ? { Size: song.size } : {}),
    IsRemote: !own,
    ETag: id,
    SupportsTranscoding: false,
    SupportsDirectStream: true,
    SupportsDirectPlay: true,
    IsInfiniteStream: false,
    RequiresOpening: false,
    RequiresClosing: false,
    RequiresLooping: false,
    SupportsProbing: true,
    MediaStreams: [{ Type: 'Audio', Index: 0, Codec: containerOf(song) === 'ogg' ? 'opus' : containerOf(song), Channels: 2, IsDefault: true, IsExternal: false, IsForced: false }],
    MediaAttachments: [],
    Formats: [],
    RequiredHttpHeaders: {},
    DefaultAudioStreamIndex: 0,
  };
}

function themeItem(song: ThemeSong, id: string, serverId: string): any {
  return {
    Name: song.name,
    ServerId: serverId,
    Id: id,
    Etag: id,
    Type: 'Audio',
    MediaType: 'Audio',
    ExtraType: 'ThemeSong',
    IsFolder: false,
    LocationType: throughServer() ? 'FileSystem' : 'Remote',
    Container: containerOf(song),
    CanDelete: false,
    CanDownload: false,
    Artists: [],
    ArtistItems: [],
    AlbumArtists: [],
    ImageTags: {},
    BackdropImageTags: [],
    MediaSources: [themeSource(song, id)],
    UserData: { PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, Played: false, Key: id, ItemId: id },
  };
}

/** A song at a supplied address: public hosts only, redirects included, and no larger than a song. */
async function sendSupplied(req: any, res: any, song: ThemeSong, signal: AbortSignal): Promise<void> {
  const upstream = await addonFetch(song.url, {
    headers: {
      'user-agent': `AIOMetadata/${buildInfo.version}`,
      'accept-encoding': 'identity',
      ...(req.headers.range ? { range: String(req.headers.range) } : {}),
    },
    signal,
  });
  const drop = () => upstream.body?.cancel().catch(() => undefined);
  const size = Number(/\/(\d+)$/.exec(upstream.headers.get('content-range') ?? '')?.[1] ?? upstream.headers.get('content-length'));
  if (![200, 206, 416].includes(upstream.status) || (upstream.status !== 416 && !(size > 0 && size <= addonFetchMaxBytes()))) {
    await drop();
    throw new Error([200, 206].includes(upstream.status) ? 'the file is too large or gives no size' : `status ${upstream.status}`);
  }
  res.status(upstream.status);
  for (const name of PASSED_ON) if (name !== 'content-type' && upstream.headers.get(name)) res.setHeader(name, upstream.headers.get(name));
  // Its own type is not trusted, as this server's address would vouch for a page.
  res.setHeader('content-type', SONG_TYPES[containerOf(song)] ?? 'application/octet-stream');
  res.setHeader('x-content-type-options', 'nosniff');
  if (req.method === 'HEAD' || !upstream.body) {
    await drop();
    res.end();
    return;
  }
  await pipeline(Readable.fromWeb(upstream.body), res);
}

const SONG_TYPES: Record<string, string> = { mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav' };

const PASSED_ON = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

const SONG_DEADLINE_MS = 120_000;

/** Sends the part of the file the app asked for as it arrives; nothing of it is kept. */
async function sendSong(req: any, res: any, song: ThemeSong): Promise<void> {
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  const timeout = envInt('ANIMETHEMES_TIMEOUT_MS', 5000, 500);
  try {
    if (song.supplied) {
      await sendSupplied(req, res, song, AbortSignal.any([gone.signal, AbortSignal.timeout(SONG_DEADLINE_MS)]));
      return;
    }
    const upstream = await request(song.url, {
      headers: {
        'User-Agent': `AIOMetadata/${buildInfo.version}`,
        ...(req.headers.range ? { range: String(req.headers.range) } : {}),
      },
      headersTimeout: timeout,
      bodyTimeout: timeout,
      signal: gone.signal,
    });
    if (![200, 206, 416].includes(upstream.statusCode)) {
      await upstream.body.dump();
      throw new Error(`status ${upstream.statusCode}`);
    }
    res.status(upstream.statusCode);
    for (const name of PASSED_ON) if (upstream.headers[name]) res.setHeader(name, upstream.headers[name]);
    // AnimeThemes refuses HEAD, so one is answered from the headers of a GET that is then dropped.
    if (req.method === 'HEAD') {
      upstream.body.on('error', () => undefined).destroy();
      res.end();
      return;
    }
    await pipeline(upstream.body, res);
  } catch (error: any) {
    if (gone.signal.aborted) return;
    logger.warn(`Theme song ${song.name} could not be played: ${error?.message || error}`);
    if (res.headersSent) res.destroy();
    else res.status(502).json({ Message: 'The theme song could not be read' });
  }
}

export function registerThemeSongs(router: any, deps: ThemeDeps): void {
  const themesOf = async (req: any): Promise<any> => {
    const itemId = String(req.params.itemId);
    const answer = (items: any[]) => ({ OwnerId: itemId, Items: items, TotalRecordCount: items.length, StartIndex: 0 });
    const config = await deps.loadConfig(req).catch(() => null);
    const sources = sourcesOf(config);
    if (!sources.length) return answer([]);
    const title = await deps.titleOf(req, itemId).catch(() => null);
    for (const source of title ? sources : []) {
      try {
        const ref = await source.refFor(title, config);
        const song = ref && (await source.songFor(ref, config));
        logger.debug(`Theme song for ${itemId}: ${song ? song.name : ref ? `none under ${ref.site}:${ref.id}` : `not known to ${source.sites[0]}`}`);
        if (song) return answer([themeItem(song, themeIdOf(ref), deps.serverIdFor(req.params.userUUID))]);
      } catch (error: any) {
        logger.warn(`Theme song for ${itemId} could not be read: ${error?.message || error}`);
      }
    }
    return answer([]);
  };

  router.get('/Items/:itemId/ThemeSongs', async (req: any, res: any) => {
    res.json(await themesOf(req));
  });

  router.get('/Items/:itemId/ThemeMedia', async (req: any, res: any) => {
    const none = { OwnerId: req.params.itemId, Items: [], TotalRecordCount: 0, StartIndex: 0 };
    res.json({ ThemeVideosResult: none, ThemeSongsResult: await themesOf(req), SoundtrackSongsResult: none });
  });

  const play = (send: (req: any, res: any, song: ThemeSong, id: string) => void) => async (req: any, res: any, next: any) => {
    const ref = themeOf(req.params?.itemId);
    if (!ref) return next();
    const config = await deps.loadConfig(req).catch(() => null);
    const source = sourcesOf(config).find((one) => one.sites.includes(ref.site));
    const song = await source?.songFor(ref, config).catch(() => null);
    if (!song) return res.status(404).json({ Message: 'Item not found' });
    send(req, res, song, themeIdOf(ref));
  };

  router.get(['/Items/:itemId', '/Users/:userId/Items/:itemId'], play((req, res, song, id) => {
    res.json(themeItem(song, id, deps.serverIdFor(req.params.userUUID)));
  }));

  const playback = play((req, res, song, id) => {
    res.json({ MediaSources: [themeSource(song, id)], PlaySessionId: issuePlaySession(req, id) });
  });
  router.get('/Items/:itemId/PlaybackInfo', playback);
  router.post('/Items/:itemId/PlaybackInfo', playback);

  router.get(
    ['/Audio/:itemId/stream', '/Audio/:itemId/stream.:ext', '/Audio/:itemId/universal', '/Audio/:itemId/universal.:ext', '/Items/:itemId/Download', '/Items/:itemId/File', '/Videos/:itemId/stream', '/Videos/:itemId/stream.:ext'],
    play((req, res, song) => {
      if (throughServer()) void sendSong(req, res, song);
      else res.redirect(302, song.url);
    })
  );
}
