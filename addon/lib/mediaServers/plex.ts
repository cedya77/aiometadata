// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { count, idsFrom, positive, text, type ExternalIds, type MediaServer, type ServerEventKind, type ServerItem } from './types';

const KINDS: Record<string, ServerEventKind> = {
  'media.play': 'start',
  'media.resume': 'resume',
  'media.pause': 'pause',
  'media.stop': 'stop',
  'media.scrobble': 'scrobble',
};

function guidIds(guids: unknown): ExternalIds {
  const found: Record<string, string> = {};
  for (const entry of Array.isArray(guids) ? guids : []) {
    const match = /^(imdb|tmdb|tvdb):\/\/(.+)$/.exec(String(entry?.id ?? ''));
    if (match && !found[match[1]]) found[match[1]] = match[2];
  }
  return idsFrom(found);
}

// Libraries still on the legacy agents name the show and its numbers in the item's own guid.
function legacyShow(guid: unknown): ServerItem['show'] | undefined {
  const match = /^com\.plexapp\.agents\.(thetvdb|themoviedb):\/\/(\d+)\/\d+\/\d+/.exec(String(guid ?? ''));
  if (!match) return undefined;
  const id = positive(match[2]);
  if (!id) return undefined;
  return match[1] === 'thetvdb' ? { ids: { tvdb: id }, numbering: 'tvdb' } : { ids: { tmdb: id }, numbering: 'tmdb' };
}

function legacyFilm(guid: unknown): ExternalIds {
  const match = /^com\.plexapp\.agents\.(imdb|themoviedb):\/\/([^?/]+)/.exec(String(guid ?? ''));
  if (!match) return {};
  return match[1] === 'imdb' ? idsFrom({ imdb: match[2] }) : idsFrom({ tmdb: match[2] });
}

export const plex: MediaServer = {
  id: 'plex',
  label: 'Plex',
  sends: (payload) => typeof payload?.event === 'string' && payload.event.startsWith('media.') && typeof payload?.Metadata === 'object',
  parse(payload) {
    const kind = KINDS[payload.event];
    const metadata = payload.Metadata ?? {};
    const type = metadata.type === 'movie' ? 'movie' : metadata.type === 'episode' ? 'episode' : null;
    if (!kind || !type) return null;

    const ids = guidIds(metadata.Guid);
    const item: ServerItem = {
      type,
      key: String(metadata.ratingKey ?? metadata.guid ?? ''),
      ids: type === 'movie' && !Object.keys(ids).length ? legacyFilm(metadata.guid) : ids,
      season: type === 'episode' ? count(metadata.parentIndex) : null,
      episode: type === 'episode' ? count(metadata.index) : null,
      title: text(metadata.title),
      showTitle: type === 'episode' ? text(metadata.grandparentTitle) : null,
    };
    const show = type === 'episode' ? legacyShow(metadata.guid) : undefined;
    if (show) item.show = show;

    return {
      server: 'plex',
      kind,
      user: text(payload.Account?.title),
      player: { app: 'Plex', device: text(payload.Player?.title, 60), deviceId: text(payload.Player?.uuid, 80), version: null },
      item,
      positionMs: count(metadata.viewOffset),
      durationMs: positive(metadata.duration) ?? null,
      completed: kind === 'scrobble' ? true : null,
      paused: kind === 'pause' ? true : kind === 'resume' || kind === 'start' ? false : null,
    };
  },
};
