// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

export interface OwnSignIn {
  /** When they chose their password, or null while they have none. */
  joinedAt: number | null;
  devices: number;
  invite: { path: string; expiresAt: number } | null;
}

export type OwnSignIns = Record<string, OwnSignIn>;

async function send<T>(url: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('The server could not be reached');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(result?.error || 'That did not work. Try again in a moment.'), { status: response.status });
  return result as T;
}

export const failureText = (error: unknown): string => (error instanceof Error ? error.message : 'That did not work');

export function askOwnSignIns(userUUID: string, password: string | undefined, act?: 'invite' | 'cancel' | 'remove', person?: string): Promise<OwnSignIns> {
  return send(`/api/jellyfin/${encodeURIComponent(userUUID)}/sign-ins${act ? `/${act}` : ''}`, { password: password || undefined, person });
}

export interface Joined {
  name: string;
  avatar: string | null;
  /** The main user's name, or null while they have not set one. */
  invitedBy: string | null;
  userUUID: string;
  signedIn: boolean;
}

const joinPath = (slug: string, act: string): string => `/api/join/${encodeURIComponent(slug)}/${act}`;

export const openJoin = (slug: string, by: { secret: string } | { password: string }): Promise<Joined> => send(joinPath(slug, 'open'), by);
export const choosePassword = (slug: string, secret: string, password: string): Promise<Joined> => send(joinPath(slug, 'password'), { secret, password });
export const approveDevice = (slug: string, password: string, code: string): Promise<{ device: string; app: string }> => send(joinPath(slug, 'approve'), { password, code });

export const PASSWORD_MIN = 8;

const JOIN = /^\/join\/([^/]+)/;

/** The link's own part of the address, on the page an invite opens. */
export function joinSlug(): string | null {
  if (!(window as Window & { JOIN_MODE?: boolean }).JOIN_MODE) return null;
  const found = window.location.pathname.match(JOIN);
  return found ? decodeURIComponent(found[1]) : null;
}
