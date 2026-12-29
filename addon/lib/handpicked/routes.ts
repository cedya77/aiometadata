// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { resolveConfigAccess } from '../configAccess';
import { REASONING_EFFORTS, reasoningEffort } from '../../utils/recommendations/provider';
import { STALLED_WEIGHTS, tuningFrom } from '../../utils/recommendations/rows';
import type { HistoryService } from '../../utils/recommendations/history';
import { ACCOUNT_SERVICE_LIST } from '../accounts';
import { chosenWebSearch } from '../../utils/webSearch';
import { countWatched, describePeople, peopleIn, usualWeb } from './people';
import { remaining } from './catalog';
import { cancelJob, jobOf, newListId, runningJobs, startBuild, startRefill } from './jobs';
import { keysFor, modelChain } from './models';
import { changeList, deleteList, markTitle, readList, readLists } from './store';
import { markWatched, unmarkWatched } from './watched';
import {
  LIST_LIMITS, MAIN, MARKS, MAX_EVERY_HOURS, PICK_KINDS, REFILLS, RENOWN, WEB_OFF, WEB_PROVIDER,
  peopleOf, scheduleOf, versionFor, type PickRequest, type PickedList,
} from './types';

const logger = consola.withTag('Handpicked');
const MAX_REQUEST = 1000;
const MAX_CHANGES = 10;
const PER_MINUTE = 5;
const starts = new LRUCache<string, number[]>({ max: 10000, ttl: 60_000 });

class BadRequest extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const said = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');

const oneOf = <T extends string | number>(options: readonly T[], value: unknown, fallback: T): T => (options.includes(value as T) ? (value as T) : fallback);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

const HISTORY_SERVICES: HistoryService[] = ['local', ...ACCOUNT_SERVICE_LIST];

type Options = Omit<PickRequest, 'request' | 'changes' | 'kinds' | 'people' | 'apart'>;

function scoreFrom(value: unknown, held: number | null): number | null {
  if (value === undefined) return held;
  if (value !== null && !(typeof value === 'number' && value >= 0 && value <= 10)) throw new BadRequest('Choose a score between 0 and 10.');
  return value as number | null;
}

/** What shapes the next search and can change without one. */
function optionsFrom(body: any, held: PickedList | null, config: any): Options {
  const histories = body.histories && typeof body.histories === 'object' ? body.histories : {};
  const web = typeof body.web === 'string' ? body.web : held?.web ?? usualWeb(config);
  return {
    useTaste: flag(body.useTaste, held?.useTaste ?? true),
    skipSeen: flag(body.skipSeen, held?.skipSeen ?? true),
    histories: {
      ...held?.histories,
      ...Object.fromEntries(peopleIn(config, config.userUUID).flatMap(({ id }) => {
        const services = Array.isArray(histories[id]) ? HISTORY_SERVICES.filter((service) => histories[id].includes(service)) : [];
        return services.length ? [[id, services]] : [];
      })),
    },
    unfinished: oneOf(STALLED_WEIGHTS, body.unfinished, held?.unfinished ?? tuningFrom(config).stalledWeight),
    web: web === WEB_OFF || web === WEB_PROVIDER || !chosenWebSearch(config, web).provider ? web : WEB_OFF,
    provider: oneOf(['gemini', 'openrouter'] as const, body.provider, held?.provider ?? 'gemini'),
    model: said(body.model, 150) || held?.model || '',
    thinking: oneOf(REASONING_EFFORTS, body.thinking, held?.thinking ?? oneOf(REASONING_EFFORTS, reasoningEffort(config), 'low')),
    renown: oneOf(RENOWN, body.renown, held?.renown ?? 'some'),
    minScore: scoreFrom(body.minScore, held?.minScore ?? null),
  };
}

function specFrom(body: any, held: PickedList | null, config: any): PickRequest {
  const request = said(body.request, MAX_REQUEST) || held?.request || '';
  if (!request) throw new BadRequest('Say what you feel like watching first.');
  const kinds = Array.isArray(body.kinds) ? PICK_KINDS.filter((kind) => body.kinds.includes(kind)) : held?.kinds ?? [];
  if (!kinds.length) throw new BadRequest('Choose movies, shows or anime.');
  const asked: unknown[] = Array.isArray(body.people) ? body.people : held?.people ?? [MAIN];
  const people = peopleIn(config, config.userUUID).map(({ id }) => id).filter((id) => asked.includes(id));
  const change = said(body.change, 300);
  return {
    ...optionsFrom(body, held, config),
    request,
    changes: [...(held && request === held.request ? held.changes : []), ...(change ? [change] : [])].slice(-MAX_CHANGES),
    kinds,
    people: people.length ? people : [MAIN],
    apart: people.length > 1 && flag(body.apart, held?.apart ?? false),
  };
}

function settingsFrom(body: any, held: PickedList | null): Pick<PickedList, 'limit' | 'refill' | 'everyHours'> {
  const everyHours = body.everyHours === undefined ? held?.everyHours ?? 24 : Number(body.everyHours);
  if (!Number.isInteger(everyHours) || everyHours < 1 || everyHours > MAX_EVERY_HOURS) throw new BadRequest('Choose something between 1 hour and 365 days.');
  return { limit: oneOf(LIST_LIMITS, body.limit, held ? oneOf(LIST_LIMITS, held.limit, 40) : 40), refill: oneOf(REFILLS, body.refill, held?.refill ?? 'low'), everyHours };
}

function countStart(userUUID: string): void {
  const recent = (starts.get(userUUID) ?? []).filter((at) => Date.now() - at < 60_000);
  if (recent.length >= PER_MINUTE) throw new BadRequest('Too many requests. Please wait a moment before trying again.', 429);
  starts.set(userUUID, [...recent, Date.now()]);
}

function outline({ versions, ...list }: PickedList) {
  const first = versions[versionFor({ ...list, versions }, list.people[0])];
  return {
    ...list,
    versions: Object.keys(versions),
    count: Math.min(first.picks.length, list.limit),
    seconds: first.seconds,
    cost: first.cost,
    backdrop: first.picks.find((title) => title.backdrop)?.backdrop ?? null,
    posters: first.picks.flatMap((title) => title.poster ?? []).slice(0, 6),
  };
}

/** One version of a list, with the titles its people have not seen since. */
async function full(list: PickedList | null, person: string, config: any, userUUID: string) {
  if (!list) return null;
  const version = versionFor(list, person);
  const { angles, suggestions, builtAt } = list.versions[version];
  return { ...outline(list), version, angles, suggestions, builtAt, picks: await remaining(list, version, config, userUUID) };
}

const keysIn = (body: any) => ({ gemini: said(body.geminiKey, 300) || undefined, openrouter: said(body.openrouterKey, 300) || undefined });

export function registerHandpickedRoutes(addon: any): void {
  const route = (method: 'get' | 'post', path: string, handle: (input: { req: any; config: any; userUUID: string; body: any }) => Promise<unknown>) => {
    addon[method](`/api/handpicked${path}`, async (req: any, res: any) => {
      try {
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const userUUID = String(body.userUUID || req.query.userUUID || '').trim();
        if (!userUUID) throw new BadRequest('userUUID is required');
        const access = await resolveConfigAccess(req, userUUID, body.password || req.get('x-config-password'));
        if (!access) throw new BadRequest('Invalid UUID or password', 401);
        res.set('Cache-Control', 'no-store');
        res.json(await handle({ req, body, userUUID, config: { ...access.config, userUUID } }));
      } catch (error: any) {
        const status = error instanceof BadRequest ? error.status : 500;
        if (status === 500) logger.warn(`${path} failed: ${error?.message || error}`);
        res.status(status).json({ error: status === 500 ? 'Something went wrong' : error.message });
      }
    });
  };

  const listOr404 = async (userUUID: string, id: string): Promise<PickedList> => {
    const list = await readList(userUUID, id);
    if (!list) throw new BadRequest('This list no longer exists', 404);
    return list;
  };

  route('get', '/lists', async ({ userUUID }) => ({
    lists: (await readLists(userUUID)).map(outline),
    jobs: runningJobs(userUUID),
  }));

  /** Who a list can be for, and what a new one starts with. */
  route('get', '/setup', async ({ config, userUUID }) => ({
    people: describePeople(config, userUUID),
    options: optionsFrom({}, null, config),
  }));

  /** How much each of them has watched, which can take a while to read. */
  route('get', '/watched', async ({ config, userUUID }) => ({ watched: await countWatched(config, userUUID) }));

  route('get', '/lists/:id', async ({ req, config, userUUID }) => {
    const job = jobOf(userUUID, req.params.id);
    const list = await readList(userUUID, req.params.id);
    if (!list && !job) throw new BadRequest('This list no longer exists', 404);
    return { list: await full(list, String(req.query.person ?? ''), config, userUUID), job };
  });

  route('post', '/build', async ({ body, config, userUUID }) => {
    const id = said(body.id, 64);
    const held = id ? await readList(userUUID, id) : null;
    const spec = specFrom(body, held, config);
    const settings = settingsFrom(body, held);
    if (!modelChain(config, spec, keysFor(config, keysIn(body))).length) throw new BadRequest('No AI key is set. Add a Gemini or OpenRouter key first.');
    countStart(userUUID);
    // A list that is gone keeps its id, since a catalog still points at it.
    const listId = /^[a-f0-9]{12}$/.test(id) ? id : newListId();
    return { job: startBuild({ config, userUUID, listId, spec, settings, keys: keysIn(body) }) };
  });

  route('post', '/lists/:id/more', async ({ req, body, config, userUUID }) => {
    const list = await listOr404(userUUID, req.params.id);
    const version = versionFor(list, said(body.person, 64));
    const left = await remaining(list, version, config, userUUID);
    if (!scheduleOf(list) && left.length >= list.limit) throw new BadRequest('This list is full. Mark a few titles, or let it get longer.');
    countStart(userUUID);
    return { job: startRefill(config, userUUID, list, version, left, keysIn(body)) };
  });

  route('post', '/lists/:id/cancel', async ({ req, userUUID }) => {
    cancelJob(userUUID, req.params.id);
    return { ok: true };
  });

  route('post', '/lists/:id/delete', async ({ req, userUUID }) => {
    cancelJob(userUUID, req.params.id);
    await deleteList(userUUID, req.params.id);
    return { ok: true };
  });

  route('post', '/lists/:id', async ({ req, body, config, userUUID }) => {
    const before = await listOr404(userUUID, req.params.id);
    const name = said(body.name, 80);
    settingsFrom(body, before);
    const list = await changeList(userUUID, req.params.id, (held) => {
      if (!held) return null;
      const settings = settingsFrom(body, held);
      const retimed = settings.refill !== held.refill || settings.everyHours !== held.everyHours;
      return {
        ...held,
        ...optionsFrom(body, held, config),
        ...settings,
        ...(name && name !== held.name ? { name, named: true } : {}),
        versions: Object.fromEntries(Object.entries(held.versions).map(([key, version]) => [key, {
          ...version,
          refillAfter: retimed ? 0 : version.refillAfter,
        }])),
      };
    });
    return { list: await full(list, said(body.person, 64), config, userUUID) };
  });

  route('post', '/lists/:id/marks', async ({ req, body, userUUID }) => {
    const list = await listOr404(userUUID, req.params.id);
    const title = body.title;
    const tmdbId = Number(title?.tmdbId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0 || !['movie', 'series'].includes(title?.kind)) throw new BadRequest('That title cannot be marked');
    const mark = (MARKS as readonly string[]).includes(body.mark) ? body.mark : null;
    const people = peopleOf(list, versionFor(list, said(body.person, 64)));
    const marked = { tmdbId, kind: title.kind, title: said(title.title, 200), year: Number(title.year) || undefined };
    const watched = mark === 'seen' ? await markWatched(userUUID, people, marked) : [];
    if (!watched) throw new BadRequest('That title could not be marked as watched. Try again in a moment.', 502);
    if (!mark && Array.isArray(body.watched)) await unmarkWatched(userUUID, people, marked, body.watched.filter((id: unknown) => typeof id === 'string'));
    await markTitle(userUUID, people, marked, mark);
    return { ok: true, watched };
  });
}
