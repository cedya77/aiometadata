// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

export type PickKind = 'movie' | 'series' | 'anime';
export type Refill = 'low' | 'every' | 'never';
export type Mark = 'seen' | 'no';
export type Provider = 'gemini' | 'openrouter';

/** What shapes the next search and can change without one. */
export interface Options {
  useTaste: boolean;
  skipSeen: boolean;
  /** By person; the main user is ''. */
  histories: Record<string, string[]>;
  unfinished: 'ignore' | 'note' | 'mild' | 'dislike';
  /** '' is off, 'provider' the AI provider's own search, anything else a search engine. */
  web: string;
  thinking: 'none' | 'minimal' | 'low' | 'medium' | 'high';
  renown: 'any' | 'some' | 'popular';
  /** The lowest audience score out of 10; 0 takes any, and null goes by the request. */
  minScore: number | null;
}

export interface Settings {
  limit: number;
  refill: Refill;
  everyHours: number;
}

/** What only a new search can change. */
export interface Asked {
  request: string;
  kinds: PickKind[];
  people: string[];
  apart: boolean;
}

export interface Person {
  id: string;
  name: string;
  avatar?: string;
  /** Every history they have, and the ones a new list starts with. */
  services: Array<{ id: string; name: string; animeOnly: boolean }>;
  history: string[];
}

export interface PickedTitle {
  tmdbId: number;
  kind: 'movie' | 'series';
  title: string;
  year?: number;
  genre?: string;
  reason?: string;
  angle: number;
  poster?: string | null;
  backdrop?: string | null;
}

export interface ListOutline extends Options, Settings, Asked {
  id: string;
  name: string;
  changes: string[];
  provider: Provider;
  model: string;
  versions: string[];
  count: number;
  backdrop: string | null;
  posters: string[];
  seconds: number;
  cost: number;
}

/** One version of a list: one person's titles, or everyone's together. */
export interface PickedList extends ListOutline {
  version: string;
  angles: Array<{ label: string; brief: string }>;
  suggestions: string[];
  builtAt: number;
  picks: PickedTitle[];
}

export interface BuildJob {
  listId: string;
  request: string;
  stage: 'reading' | 'angles' | 'choosing' | 'ordering' | 'posters' | 'done' | 'error';
  angles: Array<{ label: string; brief: string; found: number | null }>;
  posters: string[];
  version: string;
  versions: string[];
  added?: number;
  error?: string;
}

export interface AiKeys {
  geminiKey?: string;
  openrouterKey?: string;
}

export type SaveRequest = Partial<Options & Settings> & { name?: string; provider?: Provider; model?: string; person?: string };
export type BuildRequest = Partial<Options & Settings & Asked> & AiKeys & { id?: string; change?: string; provider?: Provider; model?: string };

export interface Credentials {
  userUUID: string | null;
  password: string | null;
}

export const CATALOG_PREFIX = 'handpicked.';

export const titleKey = (title: Pick<PickedTitle, 'kind' | 'tmdbId'>): string => `${title.kind === 'movie' ? 'movie' : 'tv'}:${title.tmdbId}`;

export const isRunning = (job: BuildJob | null): boolean => !!job && job.stage !== 'done' && job.stage !== 'error';

export function handpickedApi({ userUUID, password }: Credentials) {
  const call = async <T>(path: string, body?: object, options: { signal?: AbortSignal; query?: Record<string, string> } = {}): Promise<T> => {
    const query = body ? '' : `?${new URLSearchParams({ userUUID: userUUID || '', ...options.query })}`;
    const response = await fetch(`/api/handpicked${path}${query}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : password ? { 'x-config-password': password } : {},
      body: body ? JSON.stringify({ ...body, userUUID, password }) : undefined,
      signal: options.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(response.status === 401 ? 'Save your configuration and sign in to it first.' : data?.error || 'Something went wrong');
    }
    return data as T;
  };
  return {
    setup: (signal: AbortSignal) => call<{ people: Person[]; options: Options }>('/setup', undefined, { signal }),
    watched: (signal: AbortSignal) => call<{ watched: Record<string, Record<PickKind, number>> }>('/watched', undefined, { signal }),
    lists: (signal: AbortSignal) => call<{ lists: ListOutline[]; jobs: BuildJob[] }>('/lists', undefined, { signal }),
    list: (id: string, person: string, signal: AbortSignal) => call<{ list: PickedList | null; job: BuildJob | null }>(`/lists/${id}`, undefined, { signal, query: { person } }),
    build: (body: BuildRequest) => call<{ job: BuildJob }>('/build', body),
    more: (id: string, person: string, keys: AiKeys) => call<{ job: BuildJob }>(`/lists/${id}/more`, { ...keys, person }),
    cancel: (id: string) => call<{ ok: true }>(`/lists/${id}/cancel`, {}),
    remove: (id: string) => call<{ ok: true }>(`/lists/${id}/delete`, {}),
    save: (id: string, change: SaveRequest) => call<{ list: PickedList }>(`/lists/${id}`, change),
    /** Seen also marks it watched, and answers with what that added so taking it back removes only that. */
    mark: (id: string, person: string, title: PickedTitle, mark: Mark | null, watched?: string[]) => call<{ watched: string[] }>(`/lists/${id}/marks`, { person, title, mark, watched }),
  };
}
