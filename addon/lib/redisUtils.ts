// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { RedisClient } from 'bun';
const redis: RedisClient | null = require('./redisClient');
const { forgetAllHeld }: any = require('./metaMemory');

export type RedisArg = string | number | Buffer | Uint8Array;
export type RedisCommand = [string, ...RedisArg[]];

function toArg(value: RedisArg): any {
  if (typeof value === 'string' || value instanceof Uint8Array) return value;
  if (typeof value === 'number') return String(value);
  throw new TypeError(`Redis argument ${String(value)} is not a string, number or bytes`);
}

/**
 * MULTI ... EXEC on the shared connection. Every command is written in the same
 * tick, so no other caller's command can land inside the transaction. Resolves
 * to EXEC's replies; a command that failed inside the transaction has its Error
 * as its reply. Rejects when the transaction itself is refused.
 */
export function transaction(commands: RedisCommand[], client: RedisClient | null = redis): Promise<unknown[]> {
  if (!client) return Promise.reject(new Error('Redis client is not available'));
  let prepared: Array<[string, any[]]>;
  try {
    // Bun throws on a bad argument as it sends; checked before MULTI, nothing is sent.
    prepared = commands.map(([command, ...args]) => [command, args.map(toArg)]);
  } catch (error) {
    return Promise.reject(error);
  }
  const sent: Promise<unknown>[] = [client.send('MULTI', [])];
  try {
    for (const [command, args] of prepared) sent.push(client.send(command, args));
  } catch (error) {
    // Without DISCARD every later command on the shared connection would only be queued.
    for (const reply of sent) reply.catch(() => undefined);
    client.send('DISCARD', []).catch(() => undefined);
    return Promise.reject(error);
  }
  sent.push(client.send('EXEC', []));
  return Promise.all(sent).then((replies) => replies[replies.length - 1] as unknown[]);
}

/** Keys matching `pattern`, one SCAN page at a time. */
export async function* scanBatches(pattern: string, count = 1000, client: RedisClient | null = redis): AsyncGenerator<string[]> {
  if (!client) return;
  let cursor = '0';
  do {
    const [next, keys] = await client.send('SCAN', [cursor, 'MATCH', pattern, 'COUNT', String(count)]) as [string, string[]];
    cursor = next;
    if (keys.length) yield keys;
  } while (cursor !== '0');
}

interface DeleteKeysByPatternOptions {
  scanCount?: number;
  batchSize?: number;
  filter?: ((key: string) => boolean) | null;
}

export async function deleteKeysByPattern(pattern: string, options: DeleteKeysByPatternOptions = {}): Promise<number> {
  if (!redis) return 0;
  const scanCount = options.scanCount || 1000;
  const batchSize = options.batchSize || 500;
  const filter = options.filter || null;
  let totalDeleted = 0;
  forgetAllHeld();

  for await (const keys of scanBatches(pattern, scanCount)) {
    const keysToDelete = filter ? keys.filter(filter) : keys;
    for (let i = 0; i < keysToDelete.length; i += batchSize) {
      const chunk = keysToDelete.slice(i, i + batchSize);
      await redis.del(...chunk);
      totalDeleted += chunk.length;
    }
  }

  forgetAllHeld();
  return totalDeleted;
}

interface ScanKeysOptions {
  scanCount?: number;
}

export async function scanKeys(pattern: string, cb: (key: string) => Promise<void>, options: ScanKeysOptions = {}): Promise<number> {
  if (!redis) return 0;
  let processed = 0;
  for await (const keys of scanBatches(pattern, options.scanCount || 1000)) {
    for (const k of keys) {
      await cb(k);
      processed++;
    }
  }
  return processed;
}
