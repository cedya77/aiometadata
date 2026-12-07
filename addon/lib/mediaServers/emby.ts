// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { count, fromTicks, idsFrom, positive, text, type MediaServer, type ServerEventKind } from './types';

const KINDS: Record<string, ServerEventKind> = {
  'playback.start': 'start',
  'playback.unpause': 'resume',
  'playback.pause': 'pause',
  'playback.stop': 'stop',
  'playback.scrobble': 'scrobble',
  'item.markplayed': 'played',
  'item.markunplayed': 'unplayed',
};

function providerId(ids: any, ...names: string[]): unknown {
  if (!ids || typeof ids !== 'object') return undefined;
  for (const [key, value] of Object.entries(ids)) {
    if (names.includes(key.toLowerCase())) return value;
  }
  return undefined;
}

export const emby: MediaServer = {
  id: 'emby',
  label: 'Emby',
  sends: (payload) => typeof payload?.Event === 'string' && typeof payload?.Item === 'object',
  parse(payload) {
    const kind = KINDS[payload.Event];
    const source = payload.Item ?? {};
    const type = source.Type === 'Movie' ? 'movie' : source.Type === 'Episode' ? 'episode' : null;
    if (!kind || !type) return null;

    const playback = payload.PlaybackInfo ?? {};
    const session = payload.Session ?? {};
    const marking = kind === 'played' || kind === 'unplayed';
    return {
      server: 'emby',
      kind,
      user: text(payload.User?.Name),
      player: marking
        ? { app: 'Emby', device: null, deviceId: null, version: null }
        : { app: text(session.Client, 60) ?? 'Emby', device: text(session.DeviceName, 60), deviceId: text(session.DeviceId, 80), version: text(session.ApplicationVersion, 32) },
      item: {
        type,
        key: String(source.Id ?? ''),
        ids: idsFrom({
          imdb: providerId(source.ProviderIds, 'imdb'),
          tmdb: providerId(source.ProviderIds, 'tmdb', 'themoviedb'),
          tvdb: providerId(source.ProviderIds, 'tvdb', 'thetvdb'),
        }),
        season: type === 'episode' ? count(source.ParentIndexNumber) : null,
        episode: type === 'episode' ? count(source.IndexNumber) : null,
        title: text(source.Name),
        showTitle: type === 'episode' ? text(source.SeriesName) : null,
      },
      positionMs: marking ? null : fromTicks(playback.PositionTicks),
      durationMs: positive(fromTicks(source.RunTimeTicks)) ?? null,
      completed: kind === 'scrobble' ? true : kind === 'stop' && typeof playback.PlayedToCompletion === 'boolean' ? playback.PlayedToCompletion : null,
      paused: kind === 'pause' ? true : kind === 'resume' || kind === 'start' ? false : null,
    };
  },
};
