// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { userConfiguration } from './dto';
import { CULTURES } from './languageTags';

export type Fields = Record<string, unknown>;

/** The profile everyone's settings are stored under. Profile ids are trimmed, so none can be this. */
export const EVERYONE = ' everyone';

const PREFERENCE_ID = 'user-configuration';

/** Marks a row that holds only what its user chose. Older rows hold every field a client sent. */
const CHOSEN_ONLY = 'ChosenOnly';

/** Jellyfin has one language where some clients keep a list, so the two are one setting. */
const LANGUAGES = [['AudioLanguages', 'AudioLanguagePreference'], ['SubtitleLanguages', 'SubtitleLanguagePreference']];

const settingOf = (key: string): string[] => LANGUAGES.find((pair) => pair.includes(key)) ?? [key];

const isUnset = (value: unknown): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);

const same = (a: unknown, b: unknown): boolean => (isUnset(a) ? isUnset(b) : JSON.stringify(a) === JSON.stringify(b));

const only = (fields: Fields, wanted: (key: string) => boolean): Fields => Object.fromEntries(Object.entries(fields).filter(([key]) => wanted(key)));

const changedFrom = (from: Fields, fields: Fields): Set<string> =>
  new Set(Object.keys(fields).filter((key) => !same(fields[key], from[key])).flatMap(settingOf));

function differing(from: Fields, fields: Fields): Fields {
  const changed = changedFrom(from, fields);
  return only(fields, (key) => changed.has(key));
}

function layered(under: Fields, chosen: Fields): Fields {
  const replaced = new Set(Object.keys(chosen).flatMap(settingOf));
  return { ...userConfiguration(), ...only(under, (key) => !replaced.has(key)), ...chosen };
}

const rowOf = (userUUID: string, profile: string): Promise<any> =>
  require('../database').getPreferences(userUUID, profile, PREFERENCE_ID, '');

const saveRow = (userUUID: string, profile: string, row: Fields): Promise<void> =>
  require('../database').savePreferences(userUUID, profile, PREFERENCE_ID, '', row);

function chosenIn(row: any): Fields {
  const { PlayedThresholdPercent: _percent, [CHOSEN_ONLY]: chosenOnly, ...fields } = row ?? {};
  return chosenOnly ? fields : differing(userConfiguration(), fields);
}

async function read(userUUID: string, profile: string): Promise<{ row: any; inherited: Fields; configuration: Fields }> {
  const [row, everyone] = await Promise.all([rowOf(userUUID, profile), profile === EVERYONE ? null : rowOf(userUUID, EVERYONE)]);
  const inherited = layered({}, chosenIn(everyone));
  return { row, inherited, configuration: layered(inherited, chosenIn(row)) };
}

export async function readUserConfiguration(userUUID: string, profile: string): Promise<{ configuration: Fields; watchedPoint: unknown }> {
  const { row, configuration } = await read(userUUID, profile);
  return { configuration, watchedPoint: row?.PlayedThresholdPercent };
}

/** Clients send every field back, so only what differs from what this one was given counts as changed. Returns what it now holds. */
export async function writeUserConfiguration(userUUID: string, profile: string, sent: any, given: Fields | null): Promise<Fields> {
  const { row, inherited, configuration } = await read(userUUID, profile);
  const before = given ?? configuration;
  const { PlayedThresholdPercent: _percent, [CHOSEN_ONLY]: _mark, ...fields } = sent;
  const held = { ...before, ...fields };
  for (const [list, one] of LANGUAGES) {
    if (!(one in fields) || same(fields[one], before[one]) || (list in fields && !same(fields[list], before[list]))) continue;
    // A menu without the user's language reads back blank, which is not them clearing it, unless it was picked in a menu, which keeps no list.
    const meant = !isUnset(fields[one]) || isUnset(before[list]) || CULTURES.some((culture) => culture.ThreeLetterISOLanguageName === before[one]);
    if (!meant) fields[one] = before[one];
    else if (list in fields) fields[list] = [];
  }
  const changed = changedFrom(before, fields);
  await saveRow(userUUID, profile, {
    ...only(chosenIn(row), (key) => !changed.has(key)),
    ...differing(inherited, only(fields, (key) => changed.has(key))),
    [CHOSEN_ONLY]: true,
    PlayedThresholdPercent: row?.PlayedThresholdPercent,
  });
  return held;
}

export async function writeWatchedPoint(userUUID: string, profile: string, percent: number | null): Promise<void> {
  await saveRow(userUUID, profile, { ...(await rowOf(userUUID, profile)), PlayedThresholdPercent: percent ?? undefined });
}
