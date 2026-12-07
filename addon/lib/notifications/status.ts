// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import type { NotificationEvent } from './types';

const logger = consola.withTag('Notifications');
const PREF_ID = 'notification-links';

export interface LinkStatus {
  at: number;
  ok: boolean;
  event: NotificationEvent;
  /** The receiver's status code, when it answered. */
  code: number | null;
  /** What went wrong, in words; on success, what was done. */
  detail: string | null;
  /** Attempts made for this message. */
  tries: number;
  /** When the last success was, kept through later failures. */
  lastOkAt: number | null;
  /** When messages were last dropped for coming too fast, kept through later results. */
  droppedAt?: number | null;
}

const written = new LRUCache<string, true>({ max: 10000, ttl: 60 * 1000 });
const queues = new Map<string, Promise<void>>();

const throttleMs = (): number => envInt('NOTIFICATION_STATUS_WRITE_SECONDS', 60, 1) * 1000;

const DROPPED = '_dropped';

function write(userUUID: string, change: (held: Record<string, any>) => Record<string, any>): void {
  const next = (queues.get(userUUID) ?? Promise.resolve()).then(async () => {
    const database: any = require('../database');
    const held = (await database.getPreferences(userUUID, '', PREF_ID, '')) || {};
    await database.savePreferences(userUUID, '', PREF_ID, '', change(held));
  }).catch((error: any) => logger.debug(`Recording a link's status for ${userUUID} failed: ${error?.message || error}`));
  queues.set(userUUID, next);
  next.finally(() => { if (queues.get(userUUID) === next) queues.delete(userUUID); });
}

/**
 * Where a link's last message got to. A success is written at most once a throttle period per link, a
 * failure always, so the dashboard shows a problem as soon as it happens.
 */
export function noteResult(userUUID: string, linkId: string, result: Omit<LinkStatus, 'lastOkAt' | 'droppedAt'>): void {
  const throttle = `${userUUID}|${linkId}|${result.ok ? 'ok' : 'fail'}`;
  if (written.has(throttle)) return;
  written.set(throttle, true, { ttl: result.ok ? throttleMs() : 1000 });
  if (result.ok) written.delete(`${userUUID}|${linkId}|fail`);
  write(userUUID, (held) => {
    const previous: LinkStatus | undefined = held[linkId];
    const lastOkAt = result.ok ? result.at : previous?.lastOkAt ?? (previous?.ok ? previous.at : null);
    return { ...held, [linkId]: { ...result, lastOkAt } };
  });
}

/** Messages left out for coming faster than the link may send; shown beside whatever it sends next. */
export function noteDropped(userUUID: string, linkId: string): void {
  const throttle = `${userUUID}|${linkId}|dropped`;
  if (written.has(throttle)) return;
  written.set(throttle, true, { ttl: 60 * 1000 });
  const at = Date.now();
  write(userUUID, (held) => ({ ...held, [DROPPED]: { ...(held[DROPPED] ?? {}), [linkId]: at } }));
}

/** Every link's last result, keeping only links the configuration still has. */
export async function readLinkStatus(userUUID: string, linkIds: string[]): Promise<Record<string, LinkStatus>> {
  const database: any = require('../database');
  const held = (await database.getPreferences(userUUID, '', PREF_ID, '').catch(() => null)) || {};
  const out: Record<string, LinkStatus> = {};
  const dropped = held[DROPPED] && typeof held[DROPPED] === 'object' ? held[DROPPED] : {};
  for (const id of linkIds) {
    if (held[id] && typeof held[id] === 'object') out[id] = { ...held[id], droppedAt: Number(dropped[id]) || null };
  }
  return out;
}
