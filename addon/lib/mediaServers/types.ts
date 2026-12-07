// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

export type ServerEventKind = 'start' | 'resume' | 'pause' | 'progress' | 'stop' | 'scrobble' | 'played' | 'unplayed';

export interface ExternalIds {
  imdb?: string;
  tmdb?: number;
  tvdb?: number;
}

export interface ServerItem {
  type: 'movie' | 'episode';
  /** The server's own id for the item, for telling one play from another. */
  key: string;
  /** For an episode, the episode's own ids. */
  ids: ExternalIds;
  /** The show's ids, only when the payload names them. */
  show?: { ids: ExternalIds; numbering: 'tvdb' | 'tmdb' };
  season: number | null;
  episode: number | null;
  title: string | null;
  showTitle: string | null;
}

export interface ServerEvent {
  server: MediaServerId;
  kind: ServerEventKind;
  /** The server's name for the person who played it. */
  user: string | null;
  player: { app: string | null; device: string | null; deviceId: string | null; version: string | null };
  item: ServerItem;
  positionMs: number | null;
  durationMs: number | null;
  /** The server's own verdict that the play finished. */
  completed: boolean | null;
  paused: boolean | null;
}

export type MediaServerId = 'plex' | 'jellyfin' | 'emby';

export interface MediaServer {
  id: MediaServerId;
  label: string;
  /** Whether a payload is this server's. */
  sends: (payload: any) => boolean;
  /** The event, or null for one about something other than a film or an episode being played or marked. */
  parse: (payload: any) => ServerEvent | null;
}

export const TICKS_PER_MS = 10_000;

export function positive(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

export function count(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export function imdbId(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^tt\d{5,10}$/.test(text) ? text : undefined;
}

export function text(value: unknown, max = 120): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return clean ? clean.slice(0, max) : null;
}

export function fromTicks(value: unknown): number | null {
  const ticks = count(value);
  return ticks === null ? null : Math.round(ticks / TICKS_PER_MS);
}

export function idsFrom(source: { imdb?: unknown; tmdb?: unknown; tvdb?: unknown }): ExternalIds {
  const ids: ExternalIds = {};
  const imdb = imdbId(source.imdb);
  const tmdb = positive(source.tmdb);
  const tvdb = positive(source.tvdb);
  if (imdb) ids.imdb = imdb;
  if (tmdb) ids.tmdb = tmdb;
  if (tvdb) ids.tvdb = tvdb;
  return ids;
}
