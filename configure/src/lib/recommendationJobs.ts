// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

export type JobStage = 'queued' | 'reading-history' | 'building-profile' | 'choosing' | 'fetching-art' | 'done' | 'error';

export interface Job {
  catalogId: string;
  stage: JobStage;
  picks: number;
  error?: string;
  /** The settings it was started under, so a later change retires it. */
  stamp?: string;
  /** Reported by the server at least once, so its absence there means it stopped. */
  seen?: boolean;
}

/**
 * The panel's builds updated from the server's list for one profile. Server-side jobs outlive
 * the dialog by half an hour, so only builds started here are taken from it; one the server
 * reported before and no longer lists was stopped by a restart and will never finish.
 */
export function mergeJobs(existing: Record<string, Job>, key: string, listed: Job[]): Record<string, Job> {
  const next = { ...existing };
  const present = new Set<string>();
  for (const job of listed) {
    const mine = existing[`${key}|${job.catalogId}`];
    present.add(job.catalogId);
    if (mine) next[`${key}|${job.catalogId}`] = { ...job, stamp: mine.stamp, seen: true };
  }
  for (const [id, mine] of Object.entries(existing)) {
    if (!id.startsWith(`${key}|`) || !mine.seen || present.has(mine.catalogId)) continue;
    if (mine.stage === 'done' || mine.stage === 'error') continue;
    next[id] = { ...mine, stage: 'error', error: 'Stopped when the server restarted. Build it again.' };
  }
  return next;
}
