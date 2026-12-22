// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { isSecureRequest, readCookie, readCookies } from './authSession';
import { closeSignIn, endSignIns, openSignIn, readSignIn, renewSignIn, type SignIn } from './signIns';

/**
 * Opening a configuration with its password leaves a sign-in the browser holds only as an HttpOnly cookie,
 * one per configuration, so the configuration page and its home screen app open it again without asking.
 * Changing the configuration's password ends every sign-in made for it.
 */

const SHORT_TTL_MS = 12 * 60 * 60 * 1000;
const CONFIG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COOKIE_PREFIX = 'aiom_cfg_';

type Held = { id: string; signIn: SignIn } | null | 'unreadable';

const cookieName = (userUUID: string): string => `${COOKIE_PREFIX}${userUUID.toLowerCase()}`;

function setCookie(req: any, res: any, userUUID: string, id: string, signIn: { remembered: boolean; expiresAt: number }): void {
  res.cookie(cookieName(userUUID), id, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isSecureRequest(req),
    path: '/',
    ...(signIn.remembered ? { maxAge: Math.max(0, signIn.expiresAt - Date.now()) } : {}),
  });
}

function clearCookie(req: any, res: any, userUUID: string): void {
  res.clearCookie(cookieName(userUUID), { httpOnly: true, sameSite: 'strict', secure: isSecureRequest(req), path: '/' });
}

/** The live sign-in the request holds for this configuration, read once per request. */
async function sessionFor(req: any, userUUID: string): Promise<Held> {
  if (!CONFIG_ID.test(userUUID)) return null;
  const held: Map<string, Promise<Held>> = req.configSessions ?? (req.configSessions = new Map());
  const key = userUUID.toLowerCase();
  if (!held.has(key)) {
    held.set(key, (async (): Promise<Held> => {
      const found = await readSignIn('config', readCookie(req, cookieName(key)));
      if (found.status === 'unreadable') return 'unreadable';
      // A sign-in shown for another configuration is refused, not ended: it may still be good for its own.
      return found.status === 'live' && found.signIn.subject === key ? { id: found.id, signIn: found.signIn } : null;
    })());
  }
  return held.get(key)!;
}

/** Whether the request holds a sign-in for this configuration. */
export async function holdsConfigSession(req: any, userUUID: string): Promise<boolean> {
  const found = await sessionFor(req, userUUID);
  return Boolean(found && found !== 'unreadable');
}

/** Opens a sign-in for a configuration whose password was just checked. */
export async function openConfigSession(req: any, res: any, userUUID: string, remember: boolean): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  const key = userUUID.toLowerCase();
  await closeSignIn(readCookie(req, cookieName(key))).catch(() => undefined);
  const opened = await openSignIn('config', key, { remembered: remember, ttlMs: SHORT_TTL_MS });
  setCookie(req, res, key, opened.id, { remembered: remember, expiresAt: opened.expiresAt });
  req.configSessions?.delete(key);
}

/**
 * Keeps a remembered sign-in going while the configuration keeps being opened, renewing it at most once a day;
 * a cookie whose sign-in has ended is cleared. A store that did not answer leaves the cookie alone.
 */
export async function renewConfigSession(req: any, res: any, userUUID: string): Promise<void> {
  const found = await sessionFor(req, userUUID);
  if (found === 'unreadable') return;
  if (!found) {
    if (CONFIG_ID.test(userUUID) && readCookie(req, cookieName(userUUID)) !== undefined) clearCookie(req, res, userUUID);
    return;
  }
  const renewed = await renewSignIn(found.id, found.signIn).catch(() => null);
  if (renewed) setCookie(req, res, userUUID, found.id, found.signIn);
}

/** Whether the request's sign-in for this configuration was remembered, or null without one. */
export async function rememberedConfigSession(req: any, userUUID: string): Promise<boolean | null> {
  const found = await sessionFor(req, userUUID);
  return found && found !== 'unreadable' ? found.signIn.remembered : null;
}

/** The configurations this browser holds a live sign-in for; cookies whose sign-in ended are cleared. */
export async function heldConfigs(req: any, res: any): Promise<string[]> {
  const held: string[] = [];
  for (const name of readCookies(req).keys()) {
    if (!name.startsWith(COOKIE_PREFIX)) continue;
    const userUUID = name.slice(COOKIE_PREFIX.length);
    if (!CONFIG_ID.test(userUUID)) continue;
    const found = await sessionFor(req, userUUID);
    if (found === 'unreadable') continue;
    if (found) held.push(userUUID.toLowerCase());
    else clearCookie(req, res, userUUID);
  }
  return held;
}

export async function closeConfigSession(req: any, res: any, userUUID: string): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  await closeSignIn(readCookie(req, cookieName(userUUID))).catch(() => undefined);
  clearCookie(req, res, userUUID);
  req.configSessions?.delete(userUUID.toLowerCase());
}

/** Ends every sign-in made for the configuration, as a new password does. */
export async function endConfigSessions(userUUID: string): Promise<void> {
  if (!CONFIG_ID.test(userUUID)) return;
  await endSignIns('config', userUUID.toLowerCase());
}
