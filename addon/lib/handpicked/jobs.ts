// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { randomBytes } from 'crypto';
import { envInt } from '../../utils/envNumber';
import { mapWithConcurrency } from '../../utils/concurrency';
import { pickTitles, type BuildStage, type Progress } from './engine';
import type { AiKeys } from './models';
import { changeList, pruneLists } from './store';
import { scheduleOf, titleKey, versionKeys, type Angle, type PickRequest, type PickedList, type PickedTitle, type Version } from './types';

const logger = consola.withTag('Handpicked');
const DAY = 24 * 60 * 60 * 1000;
/** How many titles of each side are shown while the rest are still being found. */
const SHOWN_PER_SIDE = 4;
const KEEP_FINISHED = 30 * 60 * 1000;

export interface Job {
  listId: string;
  request: string;
  stage: BuildStage | 'done' | 'error';
  angles: Array<Angle & { found: number | null }>;
  /** Whose titles are being looked for, of everyone who gets their own. */
  version: string;
  versions: string[];
  /** Posters of what has been found so far. */
  posters: string[];
  /** Titles added to a list that was already there. */
  added?: number;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

interface Running extends Job {
  cancelled: boolean;
}

// In memory: what a finished job leaves behind is the list itself.
const jobs = new Map<string, Running>();
const keyOf = (userUUID: string, listId: string): string => `${userUUID}:${listId}`;
const active = (job: Running | undefined): job is Running => !!job && !job.cancelled && job.stage !== 'done' && job.stage !== 'error';

const shown = ({ cancelled, ...job }: Running): Job => job;

export function newListId(): string {
  return randomBytes(6).toString('hex');
}

export function jobOf(userUUID: string, listId: string): Job | null {
  const job = jobs.get(keyOf(userUUID, listId));
  return job && !job.cancelled ? shown(job) : null;
}

export function runningJobs(userUUID: string): Job[] {
  return [...jobs].filter(([key, job]) => key.startsWith(`${userUUID}:`) && active(job)).map(([, job]) => shown(job));
}

export function cancelJob(userUUID: string, listId: string): void {
  const job = jobs.get(keyOf(userUUID, listId));
  if (active(job)) job.cancelled = true;
}

function open(config: any, userUUID: string, listId: string, request: string, versions: string[]): { job: Running; progress: Progress } {
  for (const [key, held] of jobs) {
    if (held.cancelled || (held.finishedAt && held.finishedAt < Date.now() - KEEP_FINISHED)) jobs.delete(key);
  }
  const job: Running = { listId, request, stage: 'reading', angles: [], version: versions[0], versions, posters: [], startedAt: Date.now(), cancelled: false };
  jobs.set(keyOf(userUUID, listId), job);
  return {
    job,
    progress: {
      stage: (stage) => { job.stage = stage; },
      angles: (angles) => { job.angles = angles.map((angle) => ({ ...angle, found: null })); },
      found: (angle, titles) => {
        if (job.angles[angle]) job.angles[angle].found = (job.angles[angle].found ?? 0) + titles.length;
        const wall = job.posters;
        void withPosters(config, userUUID, titles.slice(0, SHOWN_PER_SIDE)).then((shownNow) => wall.push(...shownNow.flatMap((title) => title.poster ?? [])));
      },
      cancelled: () => job.cancelled,
    },
  };
}

function run(userUUID: string, job: Running, work: () => Promise<void>): void {
  const { runWithRequestContext }: any = require('../logBuffer');
  void runWithRequestContext(userUUID, work).then(() => {
    job.stage = 'done';
  }).catch((error: any) => {
    job.stage = 'error';
    job.error = error?.message || 'The list could not be made';
    if (!job.cancelled) logger.warn(`List ${job.listId} of ${userUUID} was not filled: ${job.error}`);
  }).finally(() => {
    job.finishedAt = Date.now();
  });
}

/** Posters as the user's own settings give them, which also has every title ready for the first open. */
async function withPosters(config: any, userUUID: string, picks: PickedTitle[]): Promise<PickedTitle[]> {
  const { pickedMeta }: any = require('./catalog');
  return mapWithConcurrency(picks, envInt('HANDPICKED_CONCURRENCY', 8, 1), async (pick) => {
    const meta = await pickedMeta(config, userUUID, pick);
    return { ...pick, poster: meta?.poster || pick.poster, backdrop: meta?.background || null, genre: meta?.genres?.[0] || undefined };
  });
}

export interface BuildInput {
  config: any;
  userUUID: string;
  listId: string;
  spec: PickRequest;
  settings: Pick<PickedList, 'limit' | 'refill' | 'everyHours'>;
  keys?: AiKeys;
}

const refillGap = (): number => envInt('HANDPICKED_REFILL_GAP_HOURS', 24, 1) * 60 * 60 * 1000;

/** Makes a list, or makes one again after its request changed. The titles it had stay until the new ones are in. */
export function startBuild({ config, userUUID, listId, spec, settings, keys }: BuildInput): Job {
  const running = jobs.get(keyOf(userUUID, listId));
  if (active(running)) return shown(running);
  const wanted = versionKeys(spec);
  const { job, progress } = open(config, userUUID, listId, spec.request, wanted);
  run(userUUID, job, async () => {
    void pruneLists(userUUID, config).catch(() => undefined);
    const versions: Record<string, Version> = {};
    let name = '';
    let failure: any = null;
    for (const version of wanted) {
      job.version = version;
      job.angles = [];
      job.posters = [];
      try {
        const built = await pickTitles({ config, userUUID, spec, version, keys, limit: settings.limit, progress });
        if (!built.picks.length) throw new Error('Nothing new matched this request. Try saying it another way.');
        progress.stage('posters');
        const picks = await withPosters(config, userUUID, built.picks);
        name = name || built.name;
        const wait = settings.refill === 'every' ? 0 : Date.now() + refillGap();
        versions[version] = { ...tidyAngles(built.angles, picks), suggestions: built.suggestions, filled: picks.length, builtAt: Date.now(), refillAfter: wait, seconds: built.seconds, cost: built.cost };
      } catch (error: any) {
        failure = error;
      }
      if (job.cancelled) return;
    }
    if (!Object.keys(versions).length) throw failure;
    await changeList(userUUID, listId, (held) => ({
      ...spec,
      ...settings,
      id: listId,
      name: held?.named ? held.name : name || spec.request.slice(0, 60),
      named: held?.named ?? false,
      // One person's search that failed leaves the titles they had.
      versions: Object.fromEntries(wanted.flatMap((key) => (versions[key] ?? held?.versions[key] ? [[key, versions[key] ?? held!.versions[key]]] : []))),
    }));
    if (failure) throw failure;
  });
  return shown(job);
}

/**
 * Looks for more titles for one version. A list on a schedule leads with the new ones; one that ran low has them added
 * at the end, and waits a month when the search found next to nothing.
 */
export function startRefill(config: any, userUUID: string, list: PickedList, version: string, left: PickedTitle[], keys?: AiKeys): Job {
  const running = jobs.get(keyOf(userUUID, list.id));
  if (active(running)) return shown(running);
  const { job, progress } = open(config, userUUID, list.id, list.request, [version]);
  const change = (next: (held: PickedList, own: Version) => Version) => changeList(userUUID, list.id, (held) => {
    const own = held?.versions[version];
    return held && own ? { ...held, versions: { ...held.versions, [version]: next(held, own) } } : null;
  });
  run(userUUID, job, async () => {
    const every = scheduleOf(list);
    const gap = every || refillGap();
    await change((_, own) => ({ ...own, refillAfter: Date.now() + gap }));
    const room = every ? list.limit : Math.max(0, list.limit - left.length);
    if (!room) return;
    const built = await pickTitles({ config, userUUID, spec: list, version, keys, held: list.versions[version].picks, limit: room, progress });
    progress.stage('posters');
    const fresh = await withPosters(config, userUUID, built.picks);
    if (job.cancelled) return;
    job.added = fresh.length;
    await change((held, own) => {
      const keep = new Set(left.map(titleKey));
      const old = own.picks.filter((pick) => keep.has(titleKey(pick)));
      const added = fresh.map((pick) => ({ ...pick, angle: pick.angle + own.angles.length }));
      const picks = (every ? [...added, ...old] : [...old, ...added]).slice(0, held.limit);
      return {
        ...tidyAngles([...own.angles, ...built.angles], picks),
        suggestions: built.suggestions.length ? built.suggestions : own.suggestions,
        filled: picks.length,
        builtAt: Date.now(),
        refillAfter: Date.now() + (every ? 0 : fresh.length < 5 ? 30 * DAY : gap),
        seconds: built.seconds,
        cost: built.cost,
      };
    });
  });
  return shown(job);
}

/** Sides that hold no title any more are dropped, and ones of the same name become one. */
export function tidyAngles(angles: Angle[], picks: PickedTitle[]): { angles: Angle[]; picks: PickedTitle[] } {
  const kept: Angle[] = [];
  const moved = picks.map((pick) => {
    const angle = angles[pick.angle] ?? angles[0];
    let at = kept.findIndex((one) => one.label.toLowerCase() === angle.label.toLowerCase());
    if (at < 0) at = kept.push(angle) - 1;
    return { ...pick, angle: at };
  });
  return { angles: kept, picks: moved };
}
