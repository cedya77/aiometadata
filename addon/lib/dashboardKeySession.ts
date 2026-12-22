// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import crypto from 'crypto';
import consola from 'consola';
import { isSecureRequest, readCookie } from './authSession';
import { closeSignIn, endSignIns, openSignIn, readSignIn, renewSignIn } from './signIns';

/**
 * Signing in to the dashboard with ADMIN_KEY trades the key for a sign-in the browser holds only as an
 * HttpOnly cookie, so the key itself is never kept on the device. A sign-in belongs to the key it was
 * opened with: once ADMIN_KEY changes, every sign-in opened with the old one stops working.
 */

const logger = consola.withTag('DashboardSession');

export const KEY_SESSION_COOKIE = 'aiom_admin';
const SHORT_TTL_MS = 12 * 60 * 60 * 1000;

/** Who the key is, without the key: changing ADMIN_KEY changes it. */
function fingerprint(key: string): string {
  return crypto.createHash('sha256').update(`aiom-dashboard-key:${key}`).digest('hex');
}

function setCookie(req: any, res: any, id: string, signIn: { remembered: boolean; expiresAt: number }): void {
  res.cookie(KEY_SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecureRequest(req),
    path: '/',
    ...(signIn.remembered ? { maxAge: Math.max(0, signIn.expiresAt - Date.now()) } : {}),
  });
}

export function clearKeySessionCookie(req: any, res: any): void {
  res.clearCookie(KEY_SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure: isSecureRequest(req), path: '/' });
}

/** Opens a sign-in for a key already checked against ADMIN_KEY. */
export async function openKeySession(req: any, res: any, key: string, remember: boolean): Promise<void> {
  await closeSignIn(readCookie(req, KEY_SESSION_COOKIE)).catch(() => undefined);
  const opened = await openSignIn('dashboard', fingerprint(key), { remembered: remember, ttlMs: SHORT_TTL_MS });
  setCookie(req, res, opened.id, { remembered: remember, expiresAt: opened.expiresAt });
}

/**
 * Marks the request as signed in with the admin key when its cookie holds a live sign-in for the current key.
 * A remembered sign-in is renewed at most once a day, so a device in use stays signed in. A store that did
 * not answer leaves the cookie alone.
 */
export async function attachKeySession(req: any, res: any, next: any): Promise<void> {
  req.adminKeySession = false;
  const id = readCookie(req, KEY_SESSION_COOKIE);
  const adminKey = process.env.ADMIN_KEY;
  if (!id || !adminKey) return next();
  try {
    const found = await readSignIn('dashboard', id);
    if (found.status === 'unreadable') return next();
    if (found.status !== 'live' || found.signIn.subject !== fingerprint(adminKey)) {
      if (found.status === 'live') await closeSignIn(id).catch(() => undefined);
      clearKeySessionCookie(req, res);
      return next();
    }
    req.adminKeySession = true;
    if (await renewSignIn(id, found.signIn)) setCookie(req, res, id, found.signIn);
  } catch (error: any) {
    logger.debug(`Reading a dashboard sign-in failed: ${error?.message || error}`);
  }
  next();
}

export async function closeKeySession(req: any, res: any): Promise<void> {
  await closeSignIn(readCookie(req, KEY_SESSION_COOKIE)).catch(() => undefined);
  clearKeySessionCookie(req, res);
}

/** Signs out every device signed in with the admin key, this one included. */
export async function closeAllKeySessions(req: any, res: any): Promise<void> {
  await endSignIns('dashboard');
  clearKeySessionCookie(req, res);
}
