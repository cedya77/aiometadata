// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { hasOwnHistory, historyServices, isWatched, resolveSources, rowKind, runAsProfile, titleKeys, viewerOf, watchedIndex, type HistoryService, type WatchedRow } from '../../utils/recommendations/history';
import { getTasteProfile } from '../../utils/recommendations/profile';
import { isAnimeList, trackerName } from '../trackers';
import { WEB_OFF, WEB_PROVIDER, MAIN, type PickKind, type PickRequest } from './types';

const PROFILE_WAIT = 45_000;

export interface Person {
  id: string;
  name: string;
  avatar?: string;
  /** The histories there are to choose from, and the ones a new list starts with. */
  services: Array<{ id: HistoryService; name: string; animeOnly: boolean }>;
  history: HistoryService[];
}

export interface Known {
  rows: WatchedRow[];
  keys: Set<string>;
}

/** Everyone with a history of their own; people who share the main user's are the main user here. */
export function peopleIn(config: any, userUUID: string): Array<{ id: string; name: string; avatar?: string }> {
  const { listProfiles }: any = require('../jellyfin/profiles');
  return listProfiles(config, userUUID)
    .filter((profile: any) => !profile.id || !profile.sharesHistory)
    .map((profile: any) => ({ id: profile.id ?? MAIN, name: profile.name, avatar: profile.avatar || undefined }));
}

/** Who is asking for a row, as the list knows them. */
export function viewerIn(config: any, userUUID: string): string {
  const { profile } = viewerOf(config, userUUID);
  return profile && hasOwnHistory(config, userUUID, profile) ? profile : MAIN;
}

/** The configuration as its owner saved it: a request from one person's app carries it cut to that person. */
export async function ownConfig(config: any, userUUID: string): Promise<any> {
  if (!config?.jellyfinProfileId && !viewerOf(config, userUUID).profile) return config;
  const { loadConfigFromDatabase }: any = require('../configApi');
  const saved = await loadConfigFromDatabase(userUUID).catch(() => null);
  return saved ? { ...saved, userUUID } : config;
}

async function knownTo(config: any, userUUID: string, person: string): Promise<Known> {
  return runAsProfile(config, userUUID, person || null, (own) => watchedIndex(own, userUUID, 'trackers')).catch(() => ({ rows: [], keys: new Set<string>() }));
}

/** What any of these people has watched, on every history they have, whichever ones their taste is read from. */
export async function readKnown(config: any, userUUID: string, people: string[]): Promise<Known> {
  const each = await Promise.all(people.map((person) => knownTo(config, userUUID, person)));
  if (each.length === 1) return each[0];
  const keys = new Set<string>();
  const rows: WatchedRow[] = [];
  for (const known of each) {
    for (const row of known.rows) if (!titleKeys(row).some((key) => keys.has(key))) rows.push(row);
    for (const key of known.keys) keys.add(key);
  }
  return { rows, keys };
}

type TasteSpec = Pick<PickRequest, 'histories' | 'unfinished' | 'kinds'>;

/** What recommendations read for this person; their "all" is every tracker here. */
function startingHistory(own: any): HistoryService[] {
  const services = historyServices(own);
  const { choice } = resolveSources(own);
  return choice === 'both' ? services : services.filter((service) => choice.split('+').includes(service));
}

/** Recommendations' own settings, with what the list chose in place of them. */
function tuned(config: any, person: string, spec: TasteSpec): any {
  const held = config.recommendations ?? {};
  const history = (spec.histories[person] ?? startingHistory(config)).filter((service) => spec.kinds.includes('anime') || !isAnimeList(service));
  const chosen = person ? { profiles: { ...held.profiles, [person]: { ...held.profiles?.[person], sources: history } } } : { sources: history };
  return { ...config, recommendations: { ...held, stalled_weight: spec.unfinished, ...chosen } };
}

export async function readTaste(config: any, userUUID: string, person: string, spec: TasteSpec): Promise<any | null> {
  return Promise.race([
    runAsProfile(config, userUUID, person || null, (own) => getTasteProfile(tuned(own, person, spec), userUUID)).catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), PROFILE_WAIT).unref?.()),
  ]);
}

/** Everyone a list can be for, with the histories they have. */
export function describePeople(config: any, userUUID: string): Person[] {
  return peopleIn(config, userUUID).map((person) => runAsProfile(config, userUUID, person.id || null, (own) => ({
    ...person,
    services: historyServices(own).map((id) => ({ id, name: id === 'local' ? 'This server' : trackerName(id), animeOnly: isAnimeList(id) })),
    history: startingHistory(own),
  })));
}

export async function countWatched(config: any, userUUID: string): Promise<Record<string, Record<PickKind, number>>> {
  return Object.fromEntries(await Promise.all(peopleIn(config, userUUID).map(async ({ id }) => {
    const { rows } = await knownTo(config, userUUID, id);
    const watched: Record<PickKind, number> = { movie: 0, series: 0, anime: 0 };
    for (const row of rows) if (isWatched(row)) watched[rowKind(row) as PickKind] += 1;
    return [id, watched] as const;
  })));
}

/** The web search a new list starts on: the one recommendations use. */
export function usualWeb(config: any): string {
  const settings = config?.recommendations;
  return settings?.web_search === true ? settings.web_search_via || WEB_PROVIDER : WEB_OFF;
}
