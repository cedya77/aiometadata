// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import crypto from 'crypto';
import consola from 'consola';
import redis from './redisClient';
import { envInt } from '../utils/envNumber';

/**
 * Sign-ins made in a browser: a configuration opened with its password, the dashboard opened with the admin
 * key, and an account signed in through the identity provider. The browser holds the id as an HttpOnly
 * cookie and the database holds only a hash of it, so a cache that runs out of memory signs nobody out.
 */

const logger = consola.withTag('SignIn');
const database: any = require('./database');

export type SignInKind = 'config' | 'dashboard' | 'account';

export interface SignIn {
  kind: SignInKind;
  /** The configuration, the admin key's fingerprint or the account the sign-in belongs to. */
  subject: string;
  remembered: boolean;
  data: any;
  createdAt: number;
  renewedAt: number;
  expiresAt: number;
}

/** `unreadable` is a store that did not answer, which must not be taken for a signed-out device. */
export type SignInLookup =
  | { status: 'live'; id: string; signIn: SignIn }
  | { status: 'none' }
  | { status: 'unreadable' };

const DAY_MS = 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = DAY_MS;
const SWEEP_EVERY_MS = 60 * 60 * 1000;

/** How long a kept sign-in lasts from its last renewal. */
export const rememberSignInMs = (): number => envInt('SIGN_IN_REMEMBER_DAYS', 30, 1) * DAY_MS;
const maxSignInMs = (): number => envInt('SIGN_IN_MAX_DAYS', 90, 1) * DAY_MS;

const hashOf = (id: string): string => crypto.createHash('sha256').update(id).digest('hex');

/** Use extends a kept sign-in, never past its limit counted from when it was made. */
function keptUntil(createdAt: number, now: number): number {
  return Math.min(now + rememberSignInMs(), createdAt + maxSignInMs());
}

let lastSweep = 0;
function sweep(now: number): void {
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  database.deleteExpiredSignIns(now)
    .then((removed: number) => { if (removed) logger.debug(`Removed ${removed} ended sign-in(s)`); })
    .catch((error: any) => logger.debug(`Ended sign-in sweep failed: ${error?.message || error}`));
}

/** A kept sign-in follows SIGN_IN_REMEMBER_DAYS and SIGN_IN_MAX_DAYS; any other lasts `ttlMs`. */
export async function openSignIn(
  kind: SignInKind,
  subject: string,
  options: { remembered: boolean; ttlMs: number; data?: unknown }
): Promise<{ id: string; expiresAt: number }> {
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const expiresAt = options.remembered ? keptUntil(now, now) : now + options.ttlMs;
  await database.insertSignIn({
    tokenHash: hashOf(id),
    kind,
    subject,
    remembered: options.remembered,
    data: options.data === undefined ? null : JSON.stringify(options.data),
    createdAt: now,
    renewedAt: now,
    expiresAt,
  });
  sweep(now);
  return { id, expiresAt };
}

export async function readSignIn(kind: SignInKind, id: string | undefined): Promise<SignInLookup> {
  if (!id) return { status: 'none' };
  const hash = hashOf(id);
  let row: any;
  try {
    row = await database.findSignIn(hash);
  } catch (error: any) {
    logger.warn(`Reading a sign-in failed: ${error?.message || error}`);
    return { status: 'unreadable' };
  }
  if (!row || row.kind !== kind) return { status: 'none' };
  const now = Date.now();
  // The limit is read live, so lowering SIGN_IN_MAX_DAYS ends older kept sign-ins straight away.
  const endsAt = row.remembered ? Math.min(row.expires_at, row.created_at + maxSignInMs()) : row.expires_at;
  if (endsAt <= now) {
    await database.deleteSignIn(hash).catch(() => undefined);
    return { status: 'none' };
  }
  let data: any = null;
  if (row.data) {
    try {
      data = JSON.parse(row.data);
    } catch {
      return { status: 'none' };
    }
  }
  return {
    status: 'live',
    id,
    signIn: { kind, subject: row.subject, remembered: row.remembered, data, createdAt: row.created_at, renewedAt: row.renewed_at, expiresAt: row.expires_at },
  };
}

/** Moves a kept sign-in still in use to its new end, at most once a day. Answers that end, or null when it did not move. */
export async function renewSignIn(id: string, signIn: SignIn): Promise<number | null> {
  const now = Date.now();
  if (!signIn.remembered || now - signIn.renewedAt <= RENEW_AFTER_MS) return null;
  const expiresAt = keptUntil(signIn.createdAt, now);
  if (expiresAt === signIn.expiresAt) return null;
  await database.renewSignIn(hashOf(id), now, expiresAt);
  signIn.renewedAt = now;
  signIn.expiresAt = expiresAt;
  return expiresAt;
}

export async function closeSignIn(id: string | undefined): Promise<void> {
  if (id) await database.deleteSignIn(hashOf(id));
}

/** Ends every sign-in of a kind, or of one subject of it. */
export async function endSignIns(kind: SignInKind, subject?: string): Promise<number> {
  return database.deleteSignIns(kind, subject);
}

export async function countSignIns(kind: SignInKind, subject: string): Promise<number> {
  return database.countSignIns(kind, subject, Date.now());
}

const MOVED_KEY = 'auth:sign-ins-moved';
const REDIS_PREFIXES: Record<SignInKind, string> = {
  config: 'auth:config-session:',
  dashboard: 'auth:key-session:',
  account: 'auth:session:',
};
const REDIS_LEFTOVERS = ['auth:config-session-epoch:', 'auth:key-session-epoch', 'auth:account-sessions:', 'auth:account-sessions-complete'];

/**
 * Sign-ins made while they were kept in Redis are carried into the database once, before requests are let in,
 * so the move signs nobody out. A move cut short runs again at the next start.
 */
export async function moveRedisSignIns(): Promise<number> {
  if (!redis) return 0;
  try {
    if (await redis.exists(MOVED_KEY)) return 0;
  } catch {
    return 0;
  }

  const epochs = new Map<string, number>();
  const epochOf = async (key: string): Promise<number> => {
    if (!epochs.has(key)) {
      const value = Number(await redis.get(key));
      epochs.set(key, Number.isFinite(value) ? value : 0);
    }
    return epochs.get(key)!;
  };

  const moveOne = async (kind: SignInKind, key: string): Promise<boolean> => {
    const [raw, ttl] = await Promise.all([redis.get(key), redis.pttl(key)]);
    let held: any = null;
    try {
      held = raw && ttl > 0 ? JSON.parse(raw) : null;
    } catch {
      held = null;
    }
    let subject: string | null = null;
    if (held && kind === 'config') {
      const uuid = String(held.userUUID || '').toLowerCase();
      if (uuid && held.epoch === await epochOf(`auth:config-session-epoch:${uuid}`)) subject = uuid;
    } else if (held && kind === 'dashboard') {
      if (held.key && held.epoch === await epochOf('auth:key-session-epoch')) subject = String(held.key);
    } else if (held && kind === 'account') {
      if (held.accountId) subject = String(held.accountId);
    }
    if (subject) {
      const now = Date.now();
      await database.insertSignIn({
        tokenHash: hashOf(key.slice(REDIS_PREFIXES[kind].length)),
        kind,
        subject,
        remembered: kind !== 'account' && held.remember === true,
        data: kind === 'account' ? JSON.stringify(held) : null,
        createdAt: Number(held.createdAt) || now,
        renewedAt: Number(held.renewedAt) || Number(held.createdAt) || now,
        expiresAt: now + ttl,
      });
    }
    await redis.del(key);
    return Boolean(subject);
  };

  let moved = 0;
  try {
    const leftovers: string[] = [];
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', 'auth:*', 'COUNT', 1000);
      cursor = next;
      for (const key of keys as string[]) {
        if (REDIS_LEFTOVERS.some((prefix) => key.startsWith(prefix))) {
          leftovers.push(key);
          continue;
        }
        const kind = (Object.keys(REDIS_PREFIXES) as SignInKind[]).find((k) => key.startsWith(REDIS_PREFIXES[k]));
        if (kind && await moveOne(kind, key)) moved += 1;
      }
    } while (cursor !== '0');
    for (let i = 0; i < leftovers.length; i += 500) await redis.del(...leftovers.slice(i, i + 500));
    await redis.set(MOVED_KEY, String(Date.now()));
    if (moved) logger.info(`Moved ${moved} sign-in(s) from Redis to the database`);
  } catch (error: any) {
    logger.warn(`Moving sign-ins from Redis stopped after ${moved}, the rest move at the next start: ${error?.message || error}`);
  }
  return moved;
}
