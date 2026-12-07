// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { count, fromTicks, idsFrom, positive, text, type MediaServer, type ServerEventKind } from './types';

// The official Webhook plugin's Generic destination with "Send All Properties".
export const jellyfin: MediaServer = {
  id: 'jellyfin',
  label: 'Jellyfin',
  sends: (payload) => typeof payload?.NotificationType === 'string',
  parse(payload) {
    const type = payload.ItemType === 'Movie' ? 'movie' : payload.ItemType === 'Episode' ? 'episode' : null;
    if (!type) return null;

    let kind: ServerEventKind | null = null;
    if (payload.NotificationType === 'PlaybackStart') kind = 'start';
    else if (payload.NotificationType === 'PlaybackProgress') kind = 'progress';
    else if (payload.NotificationType === 'PlaybackStop') kind = 'stop';
    else if (payload.NotificationType === 'UserDataSaved' && payload.SaveReason === 'TogglePlayed' && typeof payload.Played === 'boolean') {
      kind = payload.Played ? 'played' : 'unplayed';
    }
    if (!kind) return null;

    const marking = kind === 'played' || kind === 'unplayed';
    return {
      server: 'jellyfin',
      kind,
      user: text(payload.NotificationUsername),
      player: marking
        ? { app: 'Jellyfin', device: null, deviceId: null, version: null }
        : { app: text(payload.ClientName, 60) ?? 'Jellyfin', device: text(payload.DeviceName, 60), deviceId: text(payload.DeviceId, 80), version: null },
      item: {
        type,
        key: String(payload.ItemId ?? ''),
        ids: idsFrom({ imdb: payload.Provider_imdb, tmdb: payload.Provider_tmdb, tvdb: payload.Provider_tvdb }),
        season: type === 'episode' ? count(payload.SeasonNumber) : null,
        episode: type === 'episode' ? count(payload.EpisodeNumber) : null,
        title: text(payload.Name),
        showTitle: type === 'episode' ? text(payload.SeriesName) : null,
      },
      positionMs: marking ? null : fromTicks(payload.PlaybackPositionTicks),
      durationMs: positive(fromTicks(payload.RunTimeTicks)) ?? null,
      completed: kind === 'stop' && typeof payload.PlayedToCompletion === 'boolean' ? payload.PlayedToCompletion : null,
      paused: typeof payload.IsPaused === 'boolean' ? payload.IsPaused : kind === 'start' ? false : null,
    };
  },
};
