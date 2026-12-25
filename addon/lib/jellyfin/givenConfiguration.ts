// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { LRUCache } from 'lru-cache';
import redis from '../redisClient';
import { hashOf, tokenTtlMs } from './tokens';
import type { Fields } from './userConfiguration';

const PREFIX = 'jf:givenconfiguration:';
const local = new LRUCache<string, string>({ max: 5000 });

const turns = new Map<string, Promise<unknown>>();

/** An app can send its next change before the last is answered, so one user's settings are read and saved one at a time. */
export function inTurn<T>(userUUID: string, profile: string, work: () => Promise<T>): Promise<T> {
  const key = `${userUUID}|${profile}`;
  const run = (turns.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
  turns.set(key, run);
  run.finally(() => {
    if (turns.get(key) === run) turns.delete(key);
  }).catch(() => undefined);
  return run;
}

const keyOf = (token: string, profile: string): string => `${hashOf(token)}:${profile}`;

/** The settings a sign-in was last given or saved, which is what its app still holds. */
export async function noteGiven(token: string, profile: string, configuration: Fields): Promise<void> {
  const key = keyOf(token, profile);
  const value = JSON.stringify(configuration);
  local.set(key, value);
  if (redis) await redis.set(`${PREFIX}${key}`, value, 'PX', tokenTtlMs()).catch(() => undefined);
}

export async function givenConfiguration(token: string, profile: string): Promise<Fields | null> {
  const key = keyOf(token, profile);
  const value = (redis && (await redis.get(`${PREFIX}${key}`).catch(() => null))) ?? local.get(key);
  return value ? JSON.parse(value) : null;
}
