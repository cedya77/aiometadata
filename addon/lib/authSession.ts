// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { getSetting } from './settingsService';
import { isPermission, type Permission } from './permissions';
import { isOidcConfigured, readOidcConfig, resolvePermissions } from './oidc';
import { closeSignIn, countSignIns, endSignIns, openSignIn, readSignIn } from './signIns';

const logger = consola.withTag('AuthSession');

export const SESSION_COOKIE = 'aiom_session';
const DEFAULT_TTL_SECONDS = 24 * 60 * 60;

export { ALL_PERMISSIONS, isPermission, type Permission } from './permissions';

export interface SessionData {
  accountId: string;
  username: string;
  email: string | null;
  permissions: Permission[];
  groups: string[] | null;
  createdAt: number;
}

export function sessionTtlSeconds(): number {
  const parsed = parseInt(getSetting('SESSION_TTL_SECONDS') || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TTL_SECONDS;
}

export async function createSession(data: Omit<SessionData, 'createdAt'>): Promise<string> {
  const payload: SessionData = { ...data, createdAt: Date.now() };
  const { id } = await openSignIn('account', data.accountId, { remembered: false, ttlMs: sessionTtlSeconds() * 1000, data: payload });
  return id;
}

export async function readSession(id: string | undefined): Promise<SessionData | null> {
  if (!id) return null;
  try {
    const found = await readSignIn('account', id);
    if (found.status !== 'live' || !found.signIn.data) return null;
    const parsed = found.signIn.data;
    const stored: Permission[] = Array.isArray(parsed.permissions)
      ? parsed.permissions.filter(isPermission)
      : [];

    const config = readOidcConfig();
    if (!isOidcConfigured(config)) return null;

    if (!Array.isArray(parsed.groups)) {
      return { ...parsed, groups: null, permissions: stored };
    }

    const resolved = resolvePermissions(parsed.groups, config);
    if (resolved !== null) return { ...parsed, permissions: resolved };

    if (config.groupPermissions === null) {
      logger.error(`Group mapping is unreadable; keeping last known permissions for ${parsed.username}`);
      return { ...parsed, permissions: stored };
    }

    logger.info(`Signing out ${parsed.username}: the group mapping no longer grants access`);
    await destroySession(id);
    return null;
  } catch (error: any) {
    logger.warn(`Could not read session: ${error.message}`);
    return null;
  }
}

export async function destroySession(id: string | undefined): Promise<void> {
  try {
    await closeSignIn(id);
  } catch (error: any) {
    logger.warn(`Could not destroy session: ${error.message}`);
  }
}

export async function countAccountSessions(accountId: string): Promise<number> {
  try {
    return await countSignIns('account', accountId);
  } catch (error: any) {
    logger.warn(`Could not count sessions for ${accountId}: ${error.message}`);
    return 0;
  }
}

/** Every session for one account, used when its access is revoked. */
export async function destroyAccountSessions(accountId: string): Promise<number> {
  try {
    return await endSignIns('account', accountId);
  } catch (error: any) {
    logger.error(`Could not sign out ${accountId}: ${error.message}`);
    error.revoked = 0;
    throw error;
  }
}

/** Express has res.cookie but no reader, and one header parse beats a dependency. The first of a repeated name wins. */
export function readCookies(req: any): Map<string, string> {
  const out = new Map<string, string>();
  const header = req?.headers?.cookie;
  if (typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    if (out.has(name)) continue;
    const raw = part.slice(index + 1).trim();
    try {
      out.set(name, decodeURIComponent(raw));
    } catch {
      out.set(name, raw);
    }
  }
  return out;
}

export function readCookie(req: any, name: string): string | undefined {
  return readCookies(req).get(name);
}

export function isSecureRequest(req: any): boolean {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

export function setSessionCookie(req: any, res: any, id: string): void {
  res.cookie(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    maxAge: sessionTtlSeconds() * 1000,
    path: '/',
  });
}

export function clearSessionCookie(req: any, res: any): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
  });
}

/**
 * Attaches the session to the request without gating anything, so routes that
 * are open to everyone can still tell who is signed in.
 */
export async function attachSession(req: any, _res: any, next: any): Promise<void> {
  try {
    req.session = await readSession(readCookie(req, SESSION_COOKIE));
  } catch {
    req.session = null;
  }
  next();
}

/** `admin` is a superset, so mapping a group to it alone grants everything. */
export function hasPermission(req: any, permission: Permission): boolean {
  const permissions: Permission[] | undefined = req?.session?.permissions;
  if (!Array.isArray(permissions)) return false;
  return permissions.includes(permission) || permissions.includes('admin');
}
