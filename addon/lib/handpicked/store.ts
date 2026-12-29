// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { MarkRow } from '../featureDatabase';
import type { Mark, PickedList, PickedTitle } from './types';
import { titleKey } from './types';

const STAMP_PREFIX = 'handpicked:';
const DRAFT_DAYS = 7;

const db = (): any => require('../database');

function parse(row: any): PickedList | null {
  try {
    const list = JSON.parse(row.data);
    return list?.versions && Array.isArray(list.people) && Object.keys(list.versions).length ? { ...list, id: row.id } : null;
  } catch {
    return null;
  }
}

export const stampOf = (userUUID: string): string => `${STAMP_PREFIX}${userUUID}`;

async function changed(userUUID: string): Promise<void> {
  await require('../../utils/recommendations/refresh').bumpRowStamp(stampOf(userUUID));
}

export async function readList(userUUID: string, id: string): Promise<PickedList | null> {
  const row = await db().getHandpickedList(userUUID, id);
  return row ? parse(row) : null;
}

export async function readLists(userUUID: string): Promise<PickedList[]> {
  const rows: any[] = await db().listHandpickedLists(userUUID);
  return rows.map(parse).filter((list): list is PickedList => !!list);
}

const turns = new Map<string, Promise<unknown>>();

/** One change to a list at a time, each made on what the one before it left. */
export async function changeList(userUUID: string, id: string, change: (held: PickedList | null) => PickedList | null): Promise<PickedList | null> {
  const key = `${userUUID}:${id}`;
  const turn = (turns.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    const next = change(await readList(userUUID, id));
    if (!next) return null;
    await db().saveHandpickedList(userUUID, id, JSON.stringify(next), Date.now());
    await changed(userUUID);
    return next;
  });
  turns.set(key, turn);
  try {
    return await turn;
  } finally {
    if (turns.get(key) === turn) turns.delete(key);
  }
}

export async function deleteList(userUUID: string, id: string): Promise<void> {
  // Behind any change still being made, which would otherwise write the list back.
  await turns.get(`${userUUID}:${id}`)?.catch(() => undefined);
  await db().deleteHandpickedList(userUUID, id);
  await changed(userUUID);
}

/** Lists that were made and never added to the catalogs, or whose catalog was removed, go after a week. */
export async function pruneLists(userUUID: string, config: any): Promise<void> {
  const rows: any[] = await db().listHandpickedLists(userUUID);
  const held = JSON.stringify(config ?? {});
  const before = Date.now() - DRAFT_DAYS * 24 * 60 * 60 * 1000;
  const gone = rows.filter((row) => Number(row.updated_at) < before && !held.includes(row.id)).map((row) => row.id);
  for (const id of gone) await db().deleteHandpickedList(userUUID, id);
}

/** What any of these people marked. */
export async function readMarks(userUUID: string, people: string[]): Promise<MarkRow[]> {
  const rows: MarkRow[] = await db().listHandpickedMarks(userUUID);
  return rows.filter((row) => people.includes(row.person));
}

export async function markTitle(userUUID: string, people: string[], title: Pick<PickedTitle, 'tmdbId' | 'kind' | 'title' | 'year'>, mark: Mark | null): Promise<void> {
  for (const person of people) await db().setHandpickedMark(userUUID, person, titleKey(title), mark, title.title, title.year ?? null, Date.now());
  await changed(userUUID);
}
