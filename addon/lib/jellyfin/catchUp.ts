// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { LRUCache } from 'lru-cache';
import { envInt } from '../../utils/envNumber';
import { asProfile, dashboardShows, type ShowRow } from './dashboard';
import { profileKey } from './profiles';
import { viewingTimeZone } from './viewingHours';
import { foldPlays, safeTimeZone } from './yearReview/plays';
import { timeYear } from './yearReview/timed';

const database: any = require('../database');

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

export interface CatchUpPace {
  /** Show time a week, over the weeks read. */
  weekMs: number;
  /** Show time on the usual day with any. */
  dayMs: number;
  weeks: number;
}

export interface CatchUp {
  rows: ShowRow[];
  pace: CatchUpPace | null;
  staleDays: number;
  ms: number;
}

const paceMemo = new LRUCache<string, Promise<CatchUpPace | null>>({
  max: 100,
  ttl: envInt('JELLYFIN_DASHBOARD_STATS_TTL', 120, 10) * 1000,
});

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function readPace(userUUID: string, profile: string | null): Promise<CatchUpPace | null> {
  return asProfile(userUUID, profile, async (config) => {
    const now = Date.now();
    const span = envInt('JELLYFIN_CATCH_UP_PACE_WEEKS', 8, 1) * WEEK_MS;
    const historyKey = profileKey(config);
    const rows = await database.listWatchesBetween(userUUID, historyKey, now - span, now);
    const plays = (await foldPlays(rows, config)).filter((play) => play.kind === 'episode' && !play.batch);
    if (!plays.length) return null;
    const timed = await timeYear(userUUID, historyKey, plays, safeTimeZone(viewingTimeZone(config)));
    const days = new Map<string, number>();
    for (const play of timed.plays) days.set(play.day, (days.get(play.day) ?? 0) + play.runtimeMs);
    const total = [...days.values()].reduce((sum, ms) => sum + ms, 0);
    // A history younger than the span is measured over the weeks it has.
    const weeks = Math.max(1, Math.min(span, now - timed.plays[0].at) / WEEK_MS);
    return { weekMs: Math.round(total / weeks), dayMs: Math.round(median([...days.values()])), weeks: Math.round(weeks * 10) / 10 };
  });
}

function dashboardPace(userUUID: string, profile: string | null, fresh: boolean): Promise<CatchUpPace | null> {
  const key = `${userUUID}:${profile ?? ''}`;
  const held = fresh ? undefined : paceMemo.get(key);
  if (held) return held;
  const work = readPace(userUUID, profile);
  paceMemo.set(key, work);
  work.catch(() => paceMemo.delete(key));
  return work;
}

/** Shows with aired episodes still to watch after the one Next Up offers, and the profile's usual pace. */
export async function dashboardCatchUp(userUUID: string, profile: string | null, fresh = false): Promise<CatchUp | null> {
  const [shows, pace] = await Promise.all([dashboardShows(userUUID, profile, fresh), dashboardPace(userUUID, profile, fresh).catch(() => null)]);
  if (!shows) return null;
  return {
    rows: shows.rows.filter((row) => row.outcome === 'shown' && (row.left ?? 0) > 0),
    pace,
    staleDays: envInt('JELLYFIN_CATCH_UP_STALE_DAYS', 90, 1),
    ms: shows.ms,
  };
}
