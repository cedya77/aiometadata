// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import { NOTIFICATION_FORMATS } from './formats';
import { noteDropped, noteResult } from './status';
import type { NotificationLink, NotificationMessage } from './types';

const logger = consola.withTag('Notifications');

const REPLY_BYTES = 16 * 1024;
const MAX_WAIT_MS = 5 * 60 * 1000;
const QUEUE_MAX = 25;

export interface Attempt {
  ok: boolean;
  /** Worth trying again: no answer, a server error, or being told to slow down. */
  retry: boolean;
  code: number | null;
  detail: string | null;
  /** How long the receiver asked to wait before the next try. */
  waitMs: number | null;
}

const timeoutMs = (): number => envInt('NOTIFICATION_TIMEOUT_SECONDS', 10, 1) * 1000;
const retries = (): number => envInt('NOTIFICATION_RETRIES', 3, 0);
const perMinute = (): number => envInt('NOTIFICATION_RATE_PER_MINUTE', 20, 1);

async function readReply(response: any): Promise<string> {
  try {
    const { readCappedResponse } = require('../../utils/outboundGuard');
    return await readCappedResponse(response, REPLY_BYTES);
  } catch {
    return '';
  }
}

function retryAfterMs(response: any): number | null {
  const raw = response.headers?.get?.('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.min(MAX_WAIT_MS, Math.max(0, seconds * 1000));
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.min(MAX_WAIT_MS, Math.max(0, at - Date.now())) : null;
}

/** One try at sending a message on a link, with no retry. */
export async function attempt(link: NotificationLink, message: NotificationMessage): Promise<Attempt> {
  const format = NOTIFICATION_FORMATS[link.kind];
  const request = format.request(link, message);
  if (!request) return { ok: false, retry: false, code: null, detail: 'Nothing on this link takes that event', waitMs: null };
  const { addonFetch, isRefusedDestination } = require('../../utils/outboundGuard');
  const version = require('../buildInfo').version;
  try {
    const response = await addonFetch(request.url, {
      ...request.init,
      headers: { 'user-agent': `AIOMetadata/${version}`, ...request.init.headers },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs()),
    });
    const reply = await readReply(response);
    const code = Number(response.status);
    if (code >= 200 && code < 300) return { ok: true, retry: false, code, detail: null, waitMs: null };
    if (code >= 300 && code < 400) return { ok: false, retry: false, code, detail: `${request.label} sent it somewhere else; use the address it ends up at`, waitMs: null };
    const said = format.reply(code, reply);
    return {
      ok: false,
      retry: code === 408 || code === 425 || code === 429 || code >= 500,
      code,
      detail: said ?? `${request.label} answered ${code}${response.statusText ? ` ${response.statusText}` : ''}`,
      waitMs: retryAfterMs(response),
    };
  } catch (error: any) {
    if (isRefusedDestination(error)) {
      return { ok: false, retry: false, code: null, detail: 'This address is on a private network, which this server does not send to', waitMs: null };
    }
    const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    const cause = error?.cause?.code || error?.code;
    const detail = timedOut
      ? `${request.label} did not answer within ${Math.round(timeoutMs() / 1000)} seconds`
      : cause === 'ENOTFOUND' ? `${request.label} could not be found` : `Could not reach ${request.label}${cause ? ` (${cause})` : ''}`;
    return { ok: false, retry: true, code: null, detail, waitMs: null };
  }
}

const sentThisMinute = new LRUCache<string, number>({ max: 20000, ttl: 60 * 1000 });
const queues = new Map<string, { running: Promise<void>; waiting: number }>();

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref?.());

/** Backoff after each failed try: 10 s, 1 min, 4 min, then 4 min. */
const backoffMs = (tries: number): number => [10_000, 60_000, 240_000][Math.min(tries - 1, 2)];

async function sendWithRetries(userUUID: string, link: NotificationLink, message: NotificationMessage): Promise<void> {
  let tries = 0;
  for (;;) {
    tries += 1;
    const result = await attempt(link, message);
    if (result.ok || !result.retry || tries > retries()) {
      noteResult(userUUID, link.id, { at: Date.now(), ok: result.ok, event: message.event, code: result.code, detail: result.detail, tries });
      if (!result.ok) logger.info(`Link "${link.name}" of ${userUUID} gave up on ${message.event}: ${result.detail}`);
      else logger.debug(`Link "${link.name}" of ${userUUID} sent ${message.event} for ${message.title.name}`);
      return;
    }
    await sleep(Math.max(result.waitMs ?? 0, backoffMs(tries)));
  }
}

/**
 * Sends in the background, in order per link, so a start never lands after its stop. A link
 * sending more than its share in a minute has the rest dropped and says so.
 */
export function deliver(userUUID: string, link: NotificationLink, message: NotificationMessage): void {
  const key = `${userUUID}|${link.id}`;
  const count = (sentThisMinute.get(key) ?? 0) + 1;
  if (count > perMinute()) {
    if (count === perMinute() + 1) {
      logger.info(`Link "${link.name}" of ${userUUID} sent ${perMinute()} messages this minute; dropping the rest`);
      noteDropped(userUUID, link.id);
    }
    sentThisMinute.set(key, count, { noUpdateTTL: true });
    return;
  }
  sentThisMinute.set(key, count, { noUpdateTTL: true });

  const held = queues.get(key);
  if (held && held.waiting >= QUEUE_MAX) {
    logger.debug(`Link "${link.name}" of ${userUUID} has ${QUEUE_MAX} messages waiting; dropping ${message.event}`);
    return;
  }
  const entry = held ?? { running: Promise.resolve(), waiting: 0 };
  entry.waiting += 1;
  const running = entry.running.then(() => sendWithRetries(userUUID, link, message)).catch((error: any) =>
    logger.warn(`Link "${link.name}" of ${userUUID} failed: ${error?.message || error}`)).finally(() => {
    entry.waiting -= 1;
    if (entry.waiting === 0 && queues.get(key) === entry) queues.delete(key);
  });
  entry.running = running;
  queues.set(key, entry);
}
