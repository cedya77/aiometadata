// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { envInt } from '../../utils/envNumber';
import { startRefill } from './jobs';
import { ownConfig, readKnown, viewerIn } from './people';
import { readList, readMarks } from './store';
import { keysOf, listIdOf, peopleOf, scheduleOf, titleKey, versionFor, type PickedList, type PickedTitle, type Version } from './types';

/** A picked title as the rest of the server serves it, through the shared meta cache. */
export async function pickedMeta(config: any, userUUID: string, pick: PickedTitle): Promise<any | null> {
  const { cacheWrapMetaSmart }: any = require('../getCache');
  const { getMeta }: any = require('../getMeta');
  const type = pick.kind;
  const id = `tmdb:${pick.tmdbId}`;
  const result = await cacheWrapMetaSmart(
    userUUID,
    id,
    () => getMeta(type, config.language || 'en-US', id, config, userUUID, false),
    undefined,
    { enableErrorCaching: true, maxRetries: 2, config },
    type,
    false,
  ).catch(() => null);
  if (!result?.meta) return null;
  const { videos, ...meta } = result.meta;
  return meta;
}

/** What is left of one version: titles its people watched or marked since it was made are gone. */
export async function remaining(list: PickedList, version: string, config: any, userUUID: string): Promise<PickedTitle[]> {
  const people = peopleOf(list, version);
  const [known, marks] = await Promise.all([
    list.skipSeen ? readKnown(config, userUUID, people) : Promise.resolve(null),
    readMarks(userUUID, people).catch(() => []),
  ]);
  const marked = new Set(marks.map((mark) => mark.title_key));
  return list.versions[version].picks.filter((pick) => !marked.has(titleKey(pick)) && !(known && keysOf(pick).some((key) => known.keys.has(key)))).slice(0, list.limit);
}

export function refillDue(list: PickedList, version: Version, left: number, now = Date.now()): boolean {
  if (list.refill === 'never' || now < (version.refillAfter || 0)) return false;
  const every = scheduleOf(list);
  if (every) return now - version.builtAt >= every;
  return left <= (version.filled * Math.min(100, envInt('HANDPICKED_REFILL_BELOW', 50, 1))) / 100;
}

export async function getHandpickedCatalog(catalogId: string, page: number, config: any, userUUID: string): Promise<any[]> {
  if (!userUUID) return [];
  const list = await readList(userUUID, listIdOf(catalogId));
  if (!list) return [];
  const own = await ownConfig(config, userUUID);
  const version = versionFor(list, viewerIn(config, userUUID));
  const left = await remaining(list, version, own, userUUID);
  if (page <= 1 && refillDue(list, list.versions[version], left.length)) startRefill(own, userUUID, list, version, left);

  const pageSize = parseInt(process.env.CATALOG_LIST_ITEMS_SIZE || '20', 10) || 20;
  const from = (Math.max(1, page) - 1) * pageSize;
  const { hydrate }: any = require('../../utils/recommendations/catalog');
  return hydrate(left.slice(from, from + pageSize), config, userUUID, (pick: PickedTitle) => pickedMeta(config, userUUID, pick));
}
