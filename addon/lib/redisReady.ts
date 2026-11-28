// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { RedisClient } from 'bun';
import redis from './redisClient';

const READY_EVENT_TIMEOUT_MS = parseInt(process.env.REDIS_READY_TIMEOUT_MS || '15000', 10);
const MAX_RETRY_DELAY_MS = 5_000;

export interface WaitingInfo {
  attempt: number;
  elapsedMs: number;
  status: string;
  reason: string;
}

export interface WaitOptions {
  readyTimeoutMs?: number;
  retryDelayMs?: (attempt: number) => number;
  onWaiting?: (info: WaitingInfo) => void;
  signal?: AbortSignal;
}

const defaultRetryDelay = (attempt: number): number =>
  Math.min(MAX_RETRY_DELAY_MS, 250 * 2 ** (attempt - 1));

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Redis wait aborted');
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Redis wait aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Whether the client holds an open connection. */
export function isRedisReady(client: RedisClient | null = redis): boolean {
  return !!client && client.connected;
}

export function redisStatus(client: RedisClient | null = redis): 'ready' | 'disconnected' {
  return isRedisReady(client) ? 'ready' : 'disconnected';
}

function connectWithin(client: RedisClient, timeoutMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`Redis did not become ready within ${timeoutMs}ms`));
    }, timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Redis wait aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    client.connect().then(
      () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(); },
      (error) => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

// A server restoring its dataset accepts connections but answers LOADING to
// most commands until it is done.
async function stillLoading(client: RedisClient): Promise<boolean> {
  try {
    return /^loading:1/m.test(String(await client.send('INFO', ['persistence'])));
  } catch (error: any) {
    return /LOADING/.test(String(error?.message));
  }
}

export async function waitForClientReady(client: RedisClient, options: WaitOptions = {}): Promise<void> {
  const readyTimeoutMs = options.readyTimeoutMs ?? READY_EVENT_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? defaultRetryDelay;
  const startedAt = Date.now();
  let attempt = 0;

  for (;;) {
    throwIfAborted(options.signal);
    try {
      if (!isRedisReady(client)) await connectWithin(client, readyTimeoutMs, options.signal);
      if (await stillLoading(client)) throw new Error('Redis is still loading its dataset');
      return;
    } catch (error: any) {
      attempt++;
      throwIfAborted(options.signal);

      options.onWaiting?.({
        attempt,
        elapsedMs: Date.now() - startedAt,
        status: redisStatus(client),
        reason: error?.message || String(error)
      });

      await sleep(retryDelayMs(attempt), options.signal);
    }
  }
}

/** Waits for the shared client. Resolves only when Redis is usable. */
export function waitForRedisReady(options: WaitOptions = {}): Promise<void> {
  return waitForClientReady(redis, options);
}
