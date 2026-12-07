// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import crypto from 'crypto';
import consola from 'consola';
import redis from './redisClient';
import { isSecureRequest, readCookie } from './authSession';
import { rememberSignInSeconds } from './dashboardKeySession';

/**
 * Opening a configuration with its password leaves a session the browser holds only as an HttpOnly cookie,
 * one per configuration, so the configuration page and its home screen app open it again without asking.
 * Changing the configuration's password ends every session opened for it.
 */

const logger = consola.withTag('ConfigSession');

const PREFIX = 'auth:config-session:';
const EPOCH_PREFIX = 'auth:config-session-epoch:';
const SHORT_TTL_SECONDS = 12 * 60 * 60;
const RENEW_AFTER_MS = 24 * 60 * 60 * 1000;
const CONFIG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface ConfigSession {
  userUUID: string;
  epoch: number;
  remember: boolean;
  createdAt: number;
  renewedAt: number;
}

const cookieName = (userUUID: string): string => `aiom_cfg_${userUUID.toLowerCase()}`;

async function epochOf(userUUID: string): Promise<number> {
  const value = Number(await redis.get(`${EPOCH_PREFIX}${userUUID.toLowerCase()}`));
  return Number.isFinite(value) ? value : 0;
}

function setCookie(req: any, res: any, userUUID: string, id: string, remember: boolean): void {
  res.cookie(cookieName(userUUID), id, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecureRequest(req),
    path: '/',
    ...(remember ? { maxAge: rememberSignInSeconds() * 1000 } : {}),
  });
}

function clearCookie(req: any, res: any, userUUID: string): void {
  res.clearCookie(cookieName(userUUID), { httpOnly: true, sameSite: 'strict', secure: isSecureRequest(req), path: '/' });
}

/** The live session the request holds for this configuration, read once per request. */
async function sessionFor(req: any, userUUID: string): Promise<{ id: string; session: ConfigSession } | null> {
  if (!CONFIG_ID.test(userUUID)) return null;
  const held: Map<string, Promise<{ id: string; session: ConfigSession } | null>> = req.configSessions ?? (req.configSessions = new Map());
  const key = userUUID.toLowerCase();
  if (!held.has(key)) {
    held.set(key, (async () => {
      const id = readCookie(req, cookieName(key));
      if (!id) return null;
      try {
        const raw = await redis.get(`${PREFIX}${id}`);
        const session: ConfigSession | null = raw ? JSON.parse(raw) : null;
        // A session shown for another configuration is refused, not ended: it may still be good for its own.
        if (!session || session.userUUID !== key) return null;
        if (session.epoch !== await epochOf(key)) {
          await redis.del(`${PREFIX}${id}`).catch(() => undefined);
          return null;
        }
        return { id, session };
      } catch (error: any) {
        logger.debug(`Reading a configuration session failed: ${error?.message || error}`);
        return null;
      }
    })());
  }
  return held.get(key)!;
}

/** Whether the request holds a session for this configuration. */
export async function holdsConfigSession(req: any, userUUID: string): Promise<boolean> {
  return Boolean(await sessionFor(req, userUUID));
}

/** Opens a session for a configuration whose password was just checked. */
export async function openConfigSession(req: any, res: any, userUUID: string, remember: boolean): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  const key = userUUID.toLowerCase();
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const session: ConfigSession = { userUUID: key, epoch: await epochOf(key), remember, createdAt: now, renewedAt: now };
  await redis.set(`${PREFIX}${id}`, JSON.stringify(session), 'EX', remember ? rememberSignInSeconds() : SHORT_TTL_SECONDS);
  setCookie(req, res, key, id, remember);
  req.configSessions?.delete(key);
}

/**
 * Keeps a remembered session going while the configuration keeps being opened, renewing it at most once a day;
 * a cookie whose session has ended is cleared.
 */
export async function renewConfigSession(req: any, res: any, userUUID: string): Promise<void> {
  const found = await sessionFor(req, userUUID);
  if (!found) {
    if (CONFIG_ID.test(userUUID) && readCookie(req, cookieName(userUUID))) clearCookie(req, res, userUUID);
    return;
  }
  const { id, session } = found;
  if (!session.remember || Date.now() - session.renewedAt <= RENEW_AFTER_MS) return;
  session.renewedAt = Date.now();
  await redis.set(`${PREFIX}${id}`, JSON.stringify(session), 'EX', rememberSignInSeconds()).catch(() => undefined);
  setCookie(req, res, userUUID, id, true);
}

/** Whether the request's session for this configuration was remembered, or null without one. */
export async function rememberedConfigSession(req: any, userUUID: string): Promise<boolean | null> {
  const found = await sessionFor(req, userUUID);
  return found ? found.session.remember : null;
}

export async function closeConfigSession(req: any, res: any, userUUID: string): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  const id = readCookie(req, cookieName(userUUID));
  if (id) await redis.del(`${PREFIX}${id}`).catch(() => undefined);
  clearCookie(req, res, userUUID);
  req.configSessions?.delete(userUUID.toLowerCase());
}

/** Ends every session opened for the configuration, as a new password does. */
export async function endConfigSessions(userUUID: string): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  await redis.incr(`${EPOCH_PREFIX}${userUUID.toLowerCase()}`);
}
