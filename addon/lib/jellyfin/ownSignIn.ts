// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { randomInt, timingSafeEqual } from 'crypto';
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { profileById, profileUserId, type Profile } from './profiles';
import { attemptsHeld, pinOpens, resetAttempts, splitSecret, takeAttempt } from './pins';
import { authorizeQuickConnect } from './quickConnect';
import { revokeUserTokens, tokenTtlMs } from './tokens';

// A person's own password for their profile, which they choose through an invite link. The link's secret is in its
// fragment, so it reaches neither a log nor the preview a chat app fetches.

const database: any = require('../database');
const logger = consola.withTag('JellyfinAuth');

export const OWN_PASSWORD_MIN = 8;
// bcrypt reads no further than this.
const OWN_PASSWORD_MAX_BYTES = 72;

export interface OwnSignInRow {
  user_uuid: string;
  profile_id: string;
  slug: string;
  password_hash: string | null;
  invite_secret: string | null;
  invite_expires: number | null;
  joined_at: number | null;
}

type Answer = { status: number; body: any };
const refuse = (status: number, error: string): Answer => ({ status, body: { error } });
const GONE = refuse(410, 'This link no longer works');

const inviteLifeMs = (): number => envInt('JELLYFIN_INVITE_DAYS', 3, 1) * 86_400_000;

const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const letters = (count: number): string => Array.from({ length: count }, () => LETTERS[randomInt(LETTERS.length)]).join('');

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Checks a password under the limits: per address, so nobody else's guessing locks the person out, and per person over all addresses. */
async function passwordOpens(row: OwnSignInRow, password: string, address: string): Promise<boolean> {
  if (!row.password_hash || !password || Buffer.byteLength(password) > OWN_PASSWORD_MAX_BYTES) return false;
  const everyone = `own:${row.user_uuid}:${row.profile_id}`;
  const here = `${everyone}:${address}`;
  const ceiling = envInt('JELLYFIN_OWN_PAGE_SIGNIN_CEILING', 100, 1);
  if ((await attemptsHeld(everyone)) >= ceiling) return false;
  if (!(await takeAttempt(here, envInt('JELLYFIN_OWN_PAGE_SIGNINS', 10, 1), 3_600_000))) return false;
  if (await database.verifyPasswordHash(password, row.password_hash)) {
    await resetAttempts(here);
    return true;
  }
  await takeAttempt(everyone, ceiling, 3_600_000);
  return false;
}

/** Whether this is the password the person chose for their own profile, alone or as `password/PIN`. The main user has none. */
export async function ownPasswordOpens(userUUID: string, profile: Profile, typed: string, address: string): Promise<boolean> {
  if (!profile.id) return false;
  const row: OwnSignInRow | null = await database.getOwnSignIn(userUUID, profile.id);
  if (!row) return false;
  const [whole, split] = splitSecret(typed);
  if (await passwordOpens(row, whole.password, address)) return true;
  return Boolean(profile.pin && split) && (await passwordOpens(row, split.password, address)) && (await pinOpens(userUUID, profile, split.pin));
}

const liveInvite = (row: OwnSignInRow): boolean => Boolean(row.invite_secret) && Number(row.invite_expires) > Date.now();

/** Where each person's own sign-in stands, for whoever holds the configuration. */
export async function ownSignIns(userUUID: string): Promise<Record<string, any>> {
  const [rows, devices] = await Promise.all([
    database.listOwnSignIns(userUUID) as Promise<OwnSignInRow[]>,
    database.countJellyfinTokens(userUUID, Date.now() - tokenTtlMs()) as Promise<Record<string, number>>,
  ]);
  return Object.fromEntries(rows.map((row) => [row.profile_id, {
    joinedAt: row.password_hash ? Number(row.joined_at) || null : null,
    devices: devices[row.profile_id] ?? 0,
    invite: liveInvite(row) ? { path: `/join/${row.slug}#${row.invite_secret}`, expiresAt: Number(row.invite_expires) } : null,
  }]));
}

export async function invitePerson(userUUID: string, config: any, profileId: unknown): Promise<Answer> {
  const profile = typeof profileId === 'string' && profileId ? profileById(config, userUUID, profileId) : null;
  if (!profile?.id) return refuse(404, 'Save the configuration first, so this person exists on the server');
  await database.saveInvite(userUUID, profile.id, letters(10), letters(20), Date.now() + inviteLifeMs());
  return { status: 200, body: await ownSignIns(userUUID) };
}

export async function cancelInvite(userUUID: string, profileId: unknown): Promise<Answer> {
  await database.cancelInvite(userUUID, String(profileId ?? ''));
  return { status: 200, body: await ownSignIns(userUUID) };
}

/** Ends the password, any open invite and every device signed in as this person. */
export async function removeOwnSignIn(userUUID: string, profileId: unknown): Promise<Answer> {
  const id = String(profileId ?? '');
  if (!id) return refuse(400, 'Name the person');
  await database.deleteOwnSignIn(userUUID, id);
  await revokeUserTokens(userUUID, id);
  return { status: 200, body: await ownSignIns(userUUID) };
}

interface Joiner {
  row: OwnSignInRow;
  profile: Profile;
  config: any;
}

async function joinerOf(slug: unknown): Promise<Joiner | null> {
  const row: OwnSignInRow | null = typeof slug === 'string' && slug ? await database.getOwnSignInBySlug(slug) : null;
  if (!row) return null;
  const config = await database.getUserConfig(row.user_uuid).catch(() => null);
  const profile = config && profileById(config, row.user_uuid, row.profile_id);
  return profile ? { row, profile, config } : null;
}

const invited = (row: OwnSignInRow, secret: unknown): boolean => liveInvite(row) && typeof secret === 'string' && same(secret, row.invite_secret!);

const describe = ({ row, profile, config }: Joiner) => ({
  name: profile.name,
  avatar: profile.avatar,
  invitedBy: String(config?.jellyfinUserName ?? '').trim() || null,
  userUUID: row.user_uuid,
  userId: profileUserId(row.user_uuid, profile.id),
});

/** What the join page shows, for an unused link or the person's own password. */
export async function openJoin(slug: unknown, body: any, address: string): Promise<Answer> {
  const joiner = await joinerOf(slug);
  if (typeof body?.password === 'string') {
    if (joiner && await passwordOpens(joiner.row, body.password, address)) return { status: 200, body: { ...describe(joiner), signedIn: true } };
    return refuse(401, 'That password did not work');
  }
  return joiner && invited(joiner.row, body?.secret) ? { status: 200, body: { ...describe(joiner), signedIn: false } } : GONE;
}

export async function choosePassword(slug: unknown, body: any): Promise<Answer> {
  const joiner = await joinerOf(slug);
  if (!joiner || !invited(joiner.row, body?.secret)) return GONE;
  const password = typeof body?.password === 'string' ? body.password : '';
  if (password.length < OWN_PASSWORD_MIN) return refuse(400, `Use at least ${OWN_PASSWORD_MIN} characters`);
  if (Buffer.byteLength(password) > OWN_PASSWORD_MAX_BYTES) return refuse(400, 'That password is too long');
  const hash = await database.hashPassword(password);
  if (!(await database.takeInvite(joiner.row.slug, body.secret, hash, Date.now()))) return GONE;
  // A new password ends what the old one had signed in.
  if (joiner.row.password_hash) await revokeUserTokens(joiner.row.user_uuid, joiner.row.profile_id);
  logger.info(`A person of ${joiner.row.user_uuid} chose their own password`);
  return { status: 200, body: { ...describe(joiner), signedIn: true } };
}

/** Signs a waiting device in as this person, by their own password. */
export async function approveOwnDevice(slug: unknown, body: any, address: string): Promise<Answer> {
  const joiner = await joinerOf(slug);
  if (!joiner || !(await passwordOpens(joiner.row, String(body?.password ?? ''), address))) return refuse(401, 'That password did not work');
  const request = await authorizeQuickConnect(joiner.row.user_uuid, String(body?.code ?? ''), joiner.profile.id, true);
  if (!request) return refuse(404, 'No device is waiting with that code. Codes expire after a few minutes.');
  return { status: 200, body: { device: request.deviceName, app: request.appName } };
}
