// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];

const SEASONS_AHEAD = new Map<unknown, number>([['CURRENT', 0], ['NEXT', 1]]);

/** Discover params with a season relative to today replaced by the one it means, in UTC. */
export function withResolvedSeason(params: Record<string, any>, now: Date = new Date()): Record<string, any> {
  const ahead = SEASONS_AHEAD.get(params.season);
  if (ahead === undefined) return params;
  const quarter = Math.floor(now.getUTCMonth() / 3) + ahead;
  return { ...params, season: SEASONS[quarter % 4], seasonYear: now.getUTCFullYear() + Math.floor(quarter / 4) };
}
