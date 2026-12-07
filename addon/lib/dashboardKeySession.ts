// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import crypto from 'crypto';
import consola from 'consola';
import redis from './redisClient';
import { envInt } from '../utils/envNumber';
import { isSecureRequest, readCookie } from './authSession';

/**
 * Signing in to the dashboard with ADMIN_KEY trades the key for a session the browser holds only as an
 * HttpOnly cookie, so the key itself is never kept on the device. A session belongs to the key it was
 * opened with: once ADMIN_KEY changes, every session opened with the old one stops working.
 */

const logger = consola.withTag('DashboardSession');

export const KEY_SESSION_COOKIE = 'aiom_admin';
const PREFIX = 'auth:key-session:';
const EPOCH_KEY = 'auth:key-session-epoch';
const SHORT_TTL_SECONDS = 12 * 60 * 60;
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;

interface KeySession {
  key: string;
  epoch: number;
  remember: boolean;
  createdAt: number;
  renewedAt: number;
}

/** How long a sign-in kept on a device lasts, for the dashboard and for a configuration alike. */
export const rememberSignInSeconds = (): number => envInt('SIGN_IN_REMEMBER_DAYS', 30, 1) * 24 * 60 * 60;

/** Who the key is, without the key: changing ADMIN_KEY changes it. */
function fingerprint(key: string): string {
  return crypto.createHash('sha256').update(`aiom-dashboard-key:${key}`).digest('hex');
}

async function currentEpoch(): Promise<number> {
  const value = Number(await redis.get(EPOCH_KEY));
  return Number.isFinite(value) ? value : 0;
}

function setCookie(req: any, res: any, id: string, remember: boolean): void {
  res.cookie(KEY_SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecureRequest(req),
    path: '/',
    ...(remember ? { maxAge: rememberSignInSeconds() * 1000 } : {}),
  });
}

export function clearKeySessionCookie(req: any, res: any): void {
  res.clearCookie(KEY_SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure: isSecureRequest(req), path: '/' });
}

/** Opens a session for a key already checked against ADMIN_KEY. */
export async function openKeySession(req: any, res: any, key: string, remember: boolean): Promise<void> {
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: KeySession = { key: fingerprint(key), epoch: await currentEpoch(), remember, createdAt: now, renewedAt: now };
  await redis.set(`${PREFIX}${id}`, JSON.stringify(session), 'EX', remember ? rememberSignInSeconds() : SHORT_TTL_SECONDS);
  setCookie(req, res, id, remember);
}

/**
 * Marks the request as signed in with the admin key when its cookie holds a live session for the
 * current key. A remembered session is renewed at most once a day, so a device in use stays signed in.
 */
export async function attachKeySession(req: any, res: any, next: any): Promise<void> {
  req.adminKeySession = false;
  const id = readCookie(req, KEY_SESSION_COOKIE);
  const adminKey = process.env.ADMIN_KEY;
  if (!id || !adminKey) return next();
  try {
    const raw = await redis.get(`${PREFIX}${id}`);
    const session: KeySession | null = raw ? JSON.parse(raw) : null;
    if (!session || session.key !== fingerprint(adminKey) || session.epoch !== await currentEpoch()) {
      if (raw) await redis.del(`${PREFIX}${id}`).catch(() => undefined);
      clearKeySessionCookie(req, res);
      return next();
    }
    req.adminKeySession = true;
    if (session.remember && Date.now() - session.renewedAt > RENEW_AFTER_MS) {
      session.renewedAt = Date.now();
      await redis.set(`${PREFIX}${id}`, JSON.stringify(session), 'EX', rememberSignInSeconds());
      setCookie(req, res, id, true);
    }
  } catch (error: any) {
    logger.debug(`Reading a dashboard session failed: ${error?.message || error}`);
  }
  next();
}

export async function closeKeySession(req: any, res: any): Promise<void> {
  const id = readCookie(req, KEY_SESSION_COOKIE);
  if (id) await redis.del(`${PREFIX}${id}`).catch(() => undefined);
  clearKeySessionCookie(req, res);
}

/** Signs out every device signed in with the admin key, this one included. */
export async function closeAllKeySessions(req: any, res: any): Promise<void> {
  await redis.incr(EPOCH_KEY);
  await closeKeySession(req, res);
}
