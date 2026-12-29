// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { comparable } from '../../utils/titleMatch';

const FILLER = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'to']);

const words = (title: string): string[] => {
  const all = comparable(title).split(' ').filter(Boolean);
  const telling = all.filter((word) => !FILLER.has(word));
  return telling.length ? telling : all;
};

/** Whether two spellings are one title: a subtitle may be missing or added, but nothing may replace a word. */
export function sameName(one: string, other: string): boolean {
  const [short, long] = [words(one), words(other)].sort((a, b) => a.length - b.length);
  if (!short.length) return false;
  if (comparable(one).replace(/ /g, '') === comparable(other).replace(/ /g, '')) return true;
  const shared = short.filter((word) => long.includes(word)).length;
  return short.length > 1 ? shared / short.length >= 0.75 && long.slice(0, short.length).some((word) => short.includes(word)) : long[0] === short[0] && short[0].length > 3;
}

/** The title a suggestion names, or null when the search only offers something else. Most are settled by the one search recommendations make. */
export async function resolvePick(pick: any, config: any, genres: unknown): Promise<any | null> {
  const { resolveSuggestion }: any = require('../../utils/recommendations/rank');
  const near = await resolveSuggestion(pick, config, genres);
  if (!near || comparable(near.title) === comparable(pick.title)) return near;
  const exact = await resolveSuggestion({ ...pick, strict: true }, config, genres);
  if (exact) return exact;
  if (sameName(pick.title, near.title)) return near;
  const { alternativeTitles }: any = require('../getTmdb');
  const names: string[] = await alternativeTitles(near.kind === 'series' ? 'tv' : 'movie', near.tmdbId, config).catch(() => []);
  return names.some((name) => sameName(pick.title, name)) ? near : null;
}
