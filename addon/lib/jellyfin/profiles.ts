// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import { allowsUnrated, hasAgeRatingCap, passesAgeRating, resolveInstallFilters } from '../../utils/ageRating';
import { normaliseJellyfinId } from './idsCodec';
import { isPicturePath, pictureUploadsEnabled } from './pictures';
import { isPinHash } from './pins';
import { ACCOUNT_SERVICES, ACCOUNT_SERVICE_LIST, AccountService, accountOwner, credentialOf, trackerConfig, withAccountOwner } from '../accounts';
import { liveTvPickOf } from './livetv/pick';
import { viewingWindowOf, type ViewingWindow } from './viewingHours';
import { withTagExclusions } from '../../utils/tagExclusions';
import { EVERYONE } from './userConfiguration';

/** The main user is the configuration itself, under the id it always had. */
export interface Profile {
  /** Null for the main user. */
  id: string | null;
  name: string;
  userId: string;
  /** An image address or an uploaded picture's path, or null when none is set. */
  avatar: string | null;
  /** Profile tags this user is made of; none means every catalog. */
  tags: string[];
  /** Catalogs and collections carrying any of these are kept from this user, whatever else they carry. */
  hiddenTags: string[];
  handoffNames: string[];
  /** Whether this user is the same person as the account: its history and trackers. */
  sharesHistory: boolean;
  /** Undefined follows the main user. */
  trackerSource?: string;
  skipSource?: string | string[];
  creditsWatched?: boolean;
  watchlistServices?: string[];
  /** Overrides the configuration's stream addon for this user. */
  streamUrl?: string;
  /** Overrides the art Continue Watching and Next Up show for this user. */
  continueWatchingArt?: string;
  /** Hash of the PIN asked before anyone becomes this user. */
  pin?: string;
  viewingHours?: ViewingWindow[];
  downloads?: boolean;
  /** The Live TV groups picked for this user, as stored. */
  liveTv?: unknown;
}

export function defaultUserName(config: any, userUUID: string): string {
  return config?.jellyfinUserName || config?.addonName || userUUID.slice(0, 8);
}

const IMAGE_URL = /^https?:\/\//i;

function avatarOf(value: unknown): string | null {
  return typeof value === 'string' && (IMAGE_URL.test(value.trim()) || (isPicturePath(value) && pictureUploadsEnabled())) ? value.trim() : null;
}

/** Changes whenever the picture would, so a client drops its cached copy. */
export function avatarTag(profile: Profile): string | undefined {
  return profile.avatar ? createHash('md5').update(profile.avatar).digest('hex').slice(0, 16) : undefined;
}

export function profileUserId(userUUID: string, id: string | null): string {
  const serverId = normaliseJellyfinId(userUUID);
  if (!id) return serverId;
  return createHash('md5').update(`${serverId}|user|${id}`).digest('hex');
}

/** The id apps read and save everyone's settings under. */
export const everyoneUserId = (userUUID: string): string => profileUserId(userUUID, EVERYONE);

/** Only tags the configuration still has; a renamed or deleted one drops out. */
function knownTags(config: any, wanted: unknown): string[] {
  const registry = new Map<string, string>();
  for (const tag of Array.isArray(config?.tags) ? config.tags : []) {
    if (typeof tag?.name === 'string' && tag.name.trim()) registry.set(tag.name.trim().toLowerCase(), tag.name.trim());
  }
  const out: string[] = [];
  for (const raw of Array.isArray(wanted) ? wanted : []) {
    const stored = typeof raw === 'string' ? registry.get(raw.trim().toLowerCase()) : undefined;
    if (stored && !out.includes(stored)) out.push(stored);
  }
  return out;
}

function tagRules(config: any, tags: string[]): { viewingHours: ViewingWindow[]; downloads: boolean } {
  const wanted = new Set(tags.map((t) => t.toLowerCase()));
  const defined = (Array.isArray(config?.tags) ? config.tags : []).filter((tag: any) => typeof tag?.name === 'string' && wanted.has(tag.name.trim().toLowerCase()));
  return {
    viewingHours: defined.map((tag: any) => viewingWindowOf(tag.viewingHours)).filter(Boolean) as ViewingWindow[],
    downloads: !defined.some((tag: any) => tag.allowDownloads === false),
  };
}

function namesOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (name && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
}

export function listProfiles(config: any, userUUID: string): Profile[] {
  const mainTags = knownTags(config, config?.jellyfinUserTags);
  const profiles: Profile[] = [{
    id: null,
    name: defaultUserName(config, userUUID),
    userId: profileUserId(userUUID, null),
    avatar: avatarOf(config?.jellyfinUserAvatar),
    tags: mainTags,
    hiddenTags: knownTags(config, config?.jellyfinUserHiddenTags),
    ...tagRules(config, mainTags),
    handoffNames: namesOf(config?.jellyfinUserHandoffNames),
    sharesHistory: true,
    pin: isPinHash(config?.jellyfinUserPin) ? config.jellyfinUserPin : undefined,
    liveTv: config?.jellyfinUserLiveTv,
  }];
  const seen = new Set<string>();

  for (const user of Array.isArray(config?.jellyfinUsers) ? config.jellyfinUsers : []) {
    const id = typeof user?.id === 'string' ? user.id.trim() : '';
    const name = typeof user?.name === 'string' ? user.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const tags = knownTags(config, user.tags);
    profiles.push({
      id,
      name,
      userId: profileUserId(userUUID, id),
      avatar: avatarOf(user.avatar),
      tags,
      hiddenTags: knownTags(config, user.hiddenTags),
      ...tagRules(config, tags),
      handoffNames: namesOf(user.handoffNames),
      sharesHistory: user.trackers === true,
      trackerSource: typeof user.trackerSource === 'string' ? user.trackerSource : undefined,
      skipSource: typeof user.skipSource === 'string' ? user.skipSource : Array.isArray(user.skipSource) ? user.skipSource.map(String) : undefined,
      creditsWatched: user.creditsWatched === true,
      watchlistServices: Array.isArray(user.watchlistServices) ? user.watchlistServices.map(String) : undefined,
      streamUrl: typeof user.streamUrl === 'string' && user.streamUrl.trim() ? user.streamUrl.trim() : undefined,
      continueWatchingArt: typeof user.continueWatchingArt === 'string' ? user.continueWatchingArt : undefined,
      pin: isPinHash(user.pin) ? user.pin : undefined,
      liveTv: user.liveTv,
    });
  }

  return profiles;
}

/** A sign-in name that is not a user falls back to the main user. */
export function profileByName(config: any, userUUID: string, username: unknown): Profile {
  const wanted = String(username ?? '').trim().toLowerCase();
  const profiles = listProfiles(config, userUUID);
  return profiles.find((p) => p.id && p.name.toLowerCase() === wanted) ?? profiles[0];
}

export function profileById(config: any, userUUID: string, id: string | null | undefined): Profile | null {
  const profiles = listProfiles(config, userUUID);
  if (!id) return profiles[0];
  return profiles.find((p) => p.id === id) ?? null;
}

export function profileByUserId(config: any, userUUID: string, userId: unknown): Profile | null {
  const wanted = normaliseJellyfinId(String(userId ?? ''));
  return listProfiles(config, userUUID).find((p) => p.userId === wanted) ?? null;
}

/** A service is held only while it is connected and its own master switch is on. */
function isHeld(held: any, service: AccountService): boolean {
  if (!ACCOUNT_SERVICE_LIST.includes(service)) return false;
  if (!credentialOf(held, service)) return false;
  return trackerConfig(held, service)?.[ACCOUNT_SERVICES[service].master] !== false;
}

/** A PublicMetaDB watchlist pick also needs a chosen list; nothing else does. */
function isHeldForWatchlist(held: any, service: AccountService): boolean {
  if (!isHeld(held, service)) return false;
  return service !== 'publicmetadb' || Boolean(held.jellyfinAccounts?.publicmetadbWatchlist);
}

/** A holder's tracker pick, falling back to 'auto' once it names a service the holder doesn't hold. */
function heldTrackerSource(held: any, trackerSource: string): string {
  if (trackerSource === 'auto' || trackerSource === 'off') return trackerSource;
  return isHeld(held, trackerSource as AccountService) ? trackerSource : 'auto';
}

/** A holder's watchlist picks, dropping any whose service it doesn't hold; undefined once none are left. */
function heldWatchlistServices(held: any, watchlistServices: string[]): string[] | undefined {
  if (watchlistServices.includes('none')) return watchlistServices;
  const kept = watchlistServices.filter((token) => token === 'server' || isHeldForWatchlist(held, token.split(':')[0] as AccountService));
  return kept.length ? kept : undefined;
}

/** The same catalogs and cap an install URL naming this user's tags would get. */
export function scopeConfigToProfile(config: any, userUUID: string, id: string | null): any {
  const profile = profileById(config, userUUID, id) ?? profileById(config, userUUID, null);
  const liveTv = liveTvPickOf(profile.liveTv);
  if (!profile.id && !profile.tags.length && !profile.hiddenTags.length) {
    return liveTv || config?.jellyfinLiveTv ? { ...config, jellyfinLiveTv: liveTv } : config;
  }

  const owner = profile.id ? withAccountOwner(config, profile.id) : config;
  const owns = owner !== config;
  const held = profile.id && !profile.sharesHistory && !owns ? { ...owner, jellyfinAccounts: {} } : owner;
  // The main user keeps its own history and trackers whatever tags it picks.
  const scoped = profile.id
    ? {
        ...held,
        jellyfinProfileId: profile.id,
        jellyfinProfileTags: profile.tags,
        jellyfinProfileHiddenTags: profile.hiddenTags,
        jellyfinProfileShares: profile.sharesHistory,
        ...(profile.trackerSource
          ? { jellyfinResumeSource: owns ? heldTrackerSource(held, profile.trackerSource) : profile.trackerSource }
          : owns ? { jellyfinResumeSource: 'auto' } : {}),
        ...(profile.skipSource ? { jellyfinSkipSource: profile.skipSource } : {}),
        jellyfinCreditsWatched: profile.creditsWatched === true,
        ...(profile.watchlistServices
          ? { jellyfinWatchlistServices: owns ? heldWatchlistServices(held, profile.watchlistServices) : profile.watchlistServices }
          : owns ? { jellyfinWatchlistServices: undefined } : {}),
        ...(profile.streamUrl ? { jellyfinStreamUrl: profile.streamUrl } : {}),
        ...(profile.continueWatchingArt ? { jellyfinContinueWatchingArt: profile.continueWatchingArt } : {}),
      }
    : { ...config, jellyfinProfileTags: profile.tags, jellyfinProfileHiddenTags: profile.hiddenTags };
  scoped.jellyfinLiveTv = liveTv;
  if (profile.tags.length) {
    const { ageRating, allowUnrated } = resolveInstallFilters(config, { tags: profile.tags });
    if (ageRating) scoped.ageRating = ageRating;
    if (allowUnrated === false) scoped.allowUnratedContent = false;
  }
  return withTagExclusions(scoped, profile.tags);
}

/** The tags a scoped configuration lists catalogs for; none means all of them. */
export function profileTags(config: any): string[] {
  return Array.isArray(config?.jellyfinProfileTags) ? config.jellyfinProfileTags : [];
}

/** The tags whose catalogs and collections a scoped configuration leaves out. */
export function profileHiddenTags(config: any): string[] {
  return Array.isArray(config?.jellyfinProfileHiddenTags) ? config.jellyfinProfileHiddenTags : [];
}

/** The account's state is under the empty key; a separate viewer has its own and no trackers. */
export function profileKey(config: any): string {
  if (config?.jellyfinProfileShares === true) return '';
  return typeof config?.jellyfinProfileId === 'string' ? config.jellyfinProfileId : '';
}

export function writesTrackers(config: any): boolean {
  return !profileKey(config) || Boolean(accountOwner(config));
}

export function readsTrackers(config: any): boolean {
  return (config?.jellyfinResumeSource ?? 'auto') !== 'off';
}

/** Items built from tracker rows never went through the catalog route's cap. */
export function keepsUnderProfileCap(config: any): (item: any) => boolean {
  if (!hasAgeRatingCap(config)) return () => true;

  const cap = String(config.ageRating);
  const unrated = allowsUnrated(config);
  return (item: any) => {
    const type = item?.Type === 'Movie' ? 'movie' : 'series';
    // A null CustomRating means no US rating: it stays unrated, never the local one.
    const rating = item && 'CustomRating' in item ? item.CustomRating : item?.OfficialRating;
    return passesAgeRating(rating, type, cap, unrated);
  };
}

/** A handoff names its viewer the way the sign-in screen does, or by a name set for AIOStreams. */
function personaIdOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'user';
}

export function viewerByName(config: any, userUUID: string, name: unknown): Profile | undefined {
  const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!wanted) return undefined;
  const matches = (candidate: string) => candidate.trim().toLowerCase() === wanted || personaIdOf(candidate) === wanted;
  const profiles = listProfiles(config, userUUID);
  return profiles.find((p) => matches(p.name) || p.handoffNames.some(matches))
    ?? profiles.find((p) => p.id !== null && p.id.toLowerCase() === wanted);
}

// A user card's install link names it by id; one that matches no card must not fall back to the installation.
const CARD_ID = /^[0-9a-f]{12}$/i;

export function hasNamedViewers(config: any, userUUID: string): boolean {
  const [main, ...others] = listProfiles(config, userUUID);
  return others.length > 0 || main.handoffNames.length > 0;
}

/**
 * Who a request's `viewer` names. Null when it names nobody, so the request is the
 * installation's; undefined when it names someone this configuration does not have.
 */
export function profileForViewer(config: any, userUUID: string, name: unknown): Profile | null | undefined {
  if (name === undefined || name === null) return null;
  if (typeof name === 'string' && !name.trim()) return null;
  const byCardId = typeof name === 'string' && CARD_ID.test(name.trim());
  if (!byCardId && !hasNamedViewers(config, userUUID)) return null;
  if (typeof name !== 'string') return undefined;
  return viewerByName(config, userUUID, name);
}

/** The config a handoff request acts as; undefined when it names nobody here while others could be named. */
export function configForViewer(config: any, userUUID: string, name: unknown): any | undefined {
  const profile = profileForViewer(config, userUUID, name);
  if (profile === undefined) return undefined;
  return profile?.id ? scopeConfigToProfile(config, userUUID, profile.id) : config;
}
