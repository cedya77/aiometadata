// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { REASONING_EFFORTS } from '../../utils/recommendations/provider';
import type { HistoryService } from '../../utils/recommendations/history';
import type { StalledWeight } from '../../utils/recommendations/rows';
import { titleKeys } from '../../utils/recommendations/history';

export const HANDPICKED_PREFIX = 'handpicked.';

export const PICK_KINDS = ['movie', 'series', 'anime'] as const;
export type PickKind = (typeof PICK_KINDS)[number];

export const LIST_LIMITS = [20, 30, 40] as const;

/** When a list looks for more titles by itself: once it runs low, every so many hours, or never. */
export const REFILLS = ['low', 'every', 'never'] as const;
export type Refill = (typeof REFILLS)[number];

export const MAX_EVERY_HOURS = 365 * 24;

/** How long a list on a schedule keeps its titles before it is asked again; 0 for one without a schedule. */
export function scheduleOf(list: { refill: Refill; everyHours: number }): number {
  return list.refill === 'every' ? Math.max(1, list.everyHours || 24) * 60 * 60 * 1000 : 0;
}

/** How a series someone left unfinished counts in their taste. */
export type Unfinished = StalledWeight;

export type Thinking = (typeof REASONING_EFFORTS)[number];

/** How well known a title has to be. */
export const RENOWN = ['any', 'some', 'popular'] as const;
export type Renown = (typeof RENOWN)[number];

/** The audience score out of 10 a list asked for well rated titles holds them to, when none was set. */
export const WELL_LIKED = 5.5;

/** The web is not searched, or by the AI provider itself; anything else is the id of a search engine. */
export const WEB_OFF = '';
export const WEB_PROVIDER = 'provider';

/** The main user of a configuration, who has no profile id. */
export const MAIN = '';
/** Where the titles of a list made for several people together are held. */
export const TOGETHER = '*';

export const MARKS = ['seen', 'no'] as const;
export type Mark = (typeof MARKS)[number];

export interface PickedTitle {
  tmdbId: number;
  imdbId?: string;
  kind: 'movie' | 'series';
  title: string;
  year?: number;
  reason?: string;
  fit?: number;
  angle: number;
  votes?: number;
  score?: number;
  votesFrom?: string;
  poster?: string | null;
  backdrop?: string | null;
  genre?: string;
}

export interface Angle {
  label: string;
  brief: string;
  /** The earliest year a title found for it may be from. */
  since?: number;
}

export interface PickRequest {
  request: string;
  /** What was asked for after the first answer, oldest first. */
  changes: string[];
  kinds: PickKind[];
  useTaste: boolean;
  skipSeen: boolean;
  /** Who it is for: profile ids, MAIN for the main user. Never empty. */
  people: string[];
  /** Everyone gets titles of their own instead of one list that suits them all. */
  apart: boolean;
  /** The histories each person's taste is read from; a person not in it starts from every one they chose for recommendations. */
  histories: Record<string, HistoryService[]>;
  unfinished: Unfinished;
  web: string;
  provider: 'gemini' | 'openrouter';
  model: string;
  thinking: Thinking;
  renown: Renown;
  /** The lowest audience score out of 10; 0 takes any, and null goes by the request. */
  minScore: number | null;
}

/** The titles of one person, or of everyone together. */
export interface Version {
  angles: Angle[];
  suggestions: string[];
  picks: PickedTitle[];
  /** How many titles it held when it was last filled; low is measured from this. */
  filled: number;
  builtAt: number;
  refillAfter: number;
  /** What the last search took, for telling what the next one will; no cost where the provider does not say. */
  seconds: number;
  cost: number;
}

export interface PickedList extends PickRequest {
  id: string;
  name: string;
  /** The name was typed, so a new answer leaves it alone. */
  named: boolean;
  limit: number;
  refill: Refill;
  everyHours: number;
  versions: Record<string, Version>;
}

/** The versions a request is answered in, one search each. */
export const versionKeys = (spec: Pick<PickRequest, 'people' | 'apart'>): string[] => (spec.apart && spec.people.length > 1 ? spec.people : [spec.people.length > 1 ? TOGETHER : spec.people[0]]);

/** The people one version is for. */
export const peopleOf = (spec: Pick<PickRequest, 'people'>, key: string): string[] => (key === TOGETHER ? spec.people : [key]);

/** The version someone sees: their own, or the first for a person the list was not made for. */
export function versionFor(list: PickedList, person: string): string {
  const keys = Object.keys(list.versions);
  return keys.includes(person) ? person : keys.includes(TOGETHER) ? TOGETHER : versionKeys(list).find((key) => keys.includes(key)) ?? keys[0];
}

export const listIdOf = (catalogId: string): string => catalogId.slice(HANDPICKED_PREFIX.length);

export function isHandpickedCatalog(catalogId: unknown): boolean {
  return typeof catalogId === 'string' && catalogId.startsWith(HANDPICKED_PREFIX);
}

export function catalogTypeFor(kinds: PickKind[]): PickKind | 'all' {
  return kinds.length === 1 ? kinds[0] : 'all';
}

export function titleKey(title: { tmdbId: number; kind: string }): string {
  return `${title.kind === 'movie' ? 'movie' : 'tv'}:${title.tmdbId}`;
}

export function keysOf(title: PickedTitle): string[] {
  return titleKeys({ ...title, tmdbType: title.kind === 'movie' ? 'movie' : 'tv' });
}
