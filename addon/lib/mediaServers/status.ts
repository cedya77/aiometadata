// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import type { MediaServerId } from './types';

const logger = consola.withTag('MediaServer');
const PREF_ID = 'media-server-events';
const KEEP = 8;

export interface MediaServerStatus {
  lastAt: number | null;
  lastServer: MediaServerId | null;
  /** Server users nobody here is known as, newest first. */
  unmatched: Array<{ name: string; server: MediaServerId; at: number }>;
  /** Plays no title here could be found for, newest first. */
  unresolved: Array<{ title: string; server: MediaServerId; at: number }>;
}

const written = new LRUCache<string, true>({ max: 10000, ttl: 60 * 1000 });
const queues = new Map<string, Promise<void>>();

function update(userUUID: string, throttle: string, ttlMs: number, change: (held: any, at: number) => any): void {
  if (written.has(throttle)) return;
  written.set(throttle, true, { ttl: ttlMs });
  const at = Date.now();
  const next = (queues.get(userUUID) ?? Promise.resolve()).then(async () => {
    const database: any = require('../database');
    const held = (await database.getPreferences(userUUID, '', PREF_ID, '')) || {};
    await database.savePreferences(userUUID, '', PREF_ID, '', change(held, at));
  }).catch((error: any) => logger.debug(`Recording the status for ${userUUID} failed: ${error?.message || error}`));
  queues.set(userUUID, next);
  next.finally(() => { if (queues.get(userUUID) === next) queues.delete(userUUID); });
}

const listed = <T extends { at: number }>(held: unknown, entry: T, same: (row: T) => boolean): T[] =>
  [entry, ...(Array.isArray(held) ? (held as T[]).filter((row) => row && !same(row)) : [])].slice(0, KEEP);

const throttleMs = (): number => envInt('MEDIA_SERVER_STATUS_WRITE_SECONDS', 60, 1) * 1000;

export function noteDelivered(userUUID: string, server: MediaServerId): void {
  update(userUUID, `${userUUID}|seen|${server}`, throttleMs(), (held, at) => ({ ...held, lastAt: at, lastServer: server }));
}

export function noteUnmatched(userUUID: string, server: MediaServerId, name: string | null): void {
  const shown = name || '(no user name)';
  update(userUUID, `${userUUID}|who|${server}|${shown.toLowerCase()}`, throttleMs() * 10, (held, at) => ({
    ...held,
    lastAt: at,
    lastServer: server,
    unmatched: listed(held.unmatched, { name: shown, server, at }, (row) => row.server === server && String(row.name).toLowerCase() === shown.toLowerCase()),
  }));
}

export function noteUnresolved(userUUID: string, server: MediaServerId, title: string): void {
  update(userUUID, `${userUUID}|what|${server}|${title.toLowerCase()}`, throttleMs() * 10, (held, at) => ({
    ...held,
    unresolved: listed(held.unresolved, { title, server, at }, (row) => row.server === server && String(row.title).toLowerCase() === title.toLowerCase()),
  }));
}

/** Names someone here is now known by are left out. */
export async function readStatus(userUUID: string, knownAs: (name: string) => boolean): Promise<MediaServerStatus> {
  const database: any = require('../database');
  const held = (await database.getPreferences(userUUID, '', PREF_ID, '').catch(() => null)) || {};
  const rows = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);
  return {
    lastAt: Number(held.lastAt) || null,
    lastServer: held.lastServer ?? null,
    unmatched: rows<MediaServerStatus['unmatched'][number]>(held.unmatched).filter((row) => !knownAs(row.name)),
    unresolved: rows<MediaServerStatus['unresolved'][number]>(held.unresolved),
  };
}
