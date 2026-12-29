// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { pickedMeta } from './catalog';
import { MAIN, type PickedTitle } from './types';

type Title = Pick<PickedTitle, 'tmdbId' | 'kind' | 'title' | 'year'>;

/** Whose history a mark goes to: the main user's when they are one of those it is for, as they are the one marking. */
const watcherOf = (people: string[]): string => (people.includes(MAIN) ? MAIN : people[0]);

function withTitle<T>(userUUID: string, people: string[], title: Title, work: (req: any, item: { k: 'movie' | 'series'; t: string; i: string }) => Promise<T>): Promise<T | null> {
  const { asProfile }: any = require('../jellyfin/dashboard');
  const { clientRequest }: any = require('../jellyfin/context');
  const profile = watcherOf(people) || null;
  return asProfile(userUUID, profile, async (config: any) => {
    const meta = await pickedMeta(config, userUUID, { ...title, angle: 0 });
    return meta?.id ? work(clientRequest(userUUID, profile), { k: title.kind, t: title.kind, i: String(meta.id) }) : null;
  });
}

/** Marks a title watched as an app would, a show with every aired episode, and answers with what was not watched before. */
export function markWatched(userUUID: string, people: string[], title: Title): Promise<string[] | null> {
  return withTitle(userUUID, people, title, (req, item) => {
    const { encodeJellyfinId }: any = require('../jellyfin/ids');
    return require('../jellyfin/playstate').recordRestPlayed(req, encodeJellyfinId(item), 'dashboard');
  });
}

/** Takes back what one mark added, and nothing that was watched before it. */
export async function unmarkWatched(userUUID: string, people: string[], title: Title, itemIds: string[]): Promise<void> {
  const { decodeJellyfinId }: any = require('../jellyfin/ids');
  const videos = (await Promise.all(itemIds.map((id) => decodeJellyfinId(id)))).filter((one) => one?.k === 'movie' || one?.k === 'episode');
  if (!videos.length) return;
  await withTitle(userUUID, people, title, (req, item) => require('../jellyfin/playstate').recordClientMark(
    req,
    { played: false, title: item, videos, ...(item.k === 'series' ? { scope: 'season' } : {}) },
    'dashboard',
  ));
}
