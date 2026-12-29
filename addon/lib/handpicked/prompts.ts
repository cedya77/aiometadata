// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { TasteProfile } from '../../utils/recommendations/profile';
import type { Angle, PickKind, PickRequest, PickedTitle } from './types';

const NOUNS: Record<PickKind, string> = {
  movie: 'films',
  series: 'television series',
  anime: 'anime series or anime films',
};

export const nounFor = (kinds: PickKind[]): string => kinds.map((kind) => NOUNS[kind]).join(' or ');

/** Anime has a kind of its own, so it is left out by name when it was not asked for. */
function kindRule(kinds: PickKind[]): string {
  return kinds.includes('anime') ? '' : ' Leave out anime entirely.';
}

function asked({ request, changes }: PickRequest): string {
  return changes.length
    ? `"${request}"\nAfter seeing a first list they asked for these changes, which come before the wording above where the two disagree:\n${changes.map((change) => `- "${change}"`).join('\n')}`
    : `"${request}"`;
}

const inLanguage = (language: string, what: string): string => (language ? `Write ${what} in ${language}.` : '');

const lines = (...parts: Array<string | false | undefined>): string => parts.filter((part): part is string => typeof part === 'string').join('\n');

/** One taste as it stands, or several told apart, so what suits everyone can be weighed. */
export function tastesText(tastes: string[]): string {
  const known = tastes.filter(Boolean);
  if (tastes.length < 2 || !known.length) return known.join('');
  return tastes.map((taste, index) => `Person ${index + 1}: ${taste || 'nothing known yet'}`).join('\n\n');
}

export function tasteText(profile: TasteProfile | null): string {
  if (!profile) return '';
  const part = (label: string, values: string[]) => (values?.length ? `${label}: ${values.join('; ')}` : '');
  return [profile.summary, part('Draws them in', profile.likes), part('Turns them off', profile.dislikes), part('Steer clear of', profile.avoid)].filter(Boolean).join('\n');
}

export function anglesPrompt(spec: PickRequest, count: number, language: string): string {
  const noun = nounFor(spec.kinds);
  return lines(
    `Someone asked for ${noun}: ${asked(spec)}`,
    '',
    `Name ${count} different sides of this request to search separately, each a specific kind of ${noun} that would truly satisfy them tonight.${kindRule(spec.kinds)}`,
    'Keep every limit they set (a decade, a country, a length, a language, an age) in every side. When they name titles they loved, draw at least one side from those. Titles from every country belong in every side, so do not make a side only for being foreign unless they ask for one.',
    '',
    'For each side give "brief", what to look for in under 12 words, and "label", the same in at most three words for a button.',
    'Also give "name", a short, natural name for the whole list in at most six words, without the word "list".',
    'Also give "suggestions": three short ways they might want to change this list next, written as they would say it, at most four words each.',
    'Also give "wellLiked": true only when they ask for titles that viewers or audiences rated well, otherwise false. Not minding what critics thought is not enough by itself.',
    inLanguage(language, '"label", "name" and "suggestions"') || undefined,
    'JSON only: {"name":"…","angles":[{"label":"…","brief":"…"}],"suggestions":["…"],"wellLiked":false}',
  );
}

export interface PickContext {
  /** How many people will watch it together. */
  people: number;
  taste: string;
  watched: string[];
  /** Marked as seen or refused, or on the list already. */
  excluded: string[];
  perAngle: number;
  /** The lowest audience score out of 10; 0 for none. */
  minScore: number;
  language: string;
}

export const PICK_SYSTEM = 'You pick titles to watch from a request in someone\'s own words. Every title must be real. Respond with JSON only.';

export function picksPrompt(spec: PickRequest, angle: Angle, context: PickContext, web = ''): string {
  const noun = nounFor(spec.kinds);
  return lines(
    `It is ${new Date().getFullYear()}. What they asked for, in their own words:`,
    asked(spec),
    '',
    context.people > 1 && `${context.people} people will watch these together, so every title has to work for all of them, not for one at the cost of another.\n`,
    context.taste && `About their taste, to break ties and set the tone. The request comes first; do not let this pull the list away from it:\n${context.taste}\n`,
    context.watched.length > 0 && `Already watched, never repeat these:\n${context.watched.join(', ')}\n`,
    context.excluded.length > 0 && `They have seen, refused or already been given these, never repeat them:\n${context.excluded.join(', ')}\n`,
    web && `From the web just now. Candidates and context, not a list to copy; skip what does not fit:\n${web}\n`,
    `List up to ${context.perAngle} ${noun}, strictly best match first.${kindRule(spec.kinds)} Cover only this side of the request, other sides are asked for separately: ${angle.brief}.`,
    'Read what the request implies as well as what it says: a title they name as loved shows the feeling they want. They have most likely seen it and the ones made around it, so lead with others, but a newer entry or remake in the same series is welcome.',
    'When they say they have already seen the famous or well rated ones, believe it even where the history does not show them: the history is incomplete. Then leave out the blockbusters and classics anyone would name first for this request, and their sequels, and go one layer deeper: solid titles that were overlooked, dismissed by critics, older, foreign or made for a smaller audience, but still fun to watch tonight.',
    'Titles from any country count, on how well they fit and how much viewers enjoyed them. Do not add one only for variety.',
    context.minScore > 0 && `Only titles viewers gave at least ${context.minScore} out of 10 on IMDb.`,
    'Stay inside the request the whole way down. If you run out of titles that truly fit, stop early; a shorter list is better than a drifting one.',
    'Only real, released titles findable on TMDB, under the title TMDB uses in English.',
    'Score "fit" 1 to 10 honestly against the request, not against general quality. If a pick is a stretch, say so with a low score.',
    'Give each a reason under 15 words that ties it to the request.',
    inLanguage(context.language, 'every reason') || undefined,
    'Return JSON: {"picks":[{"title":"…","year":1999,"kind":"movie"|"series","fit":8,"reason":"…"}]}',
  );
}

type Candidate = Pick<PickedTitle, 'title' | 'year' | 'reason' | 'score' | 'votes'>;

/** What viewers made of a title; nothing where nobody has rated it. */
const receivedAs = ({ score, votes }: Candidate): string => (score && votes ? ` [viewers ${score.toFixed(1)}/10, ${votes} votes]` : '');

export function orderPrompt(spec: PickRequest, candidates: Candidate[]): string {
  return lines(
    `Someone asked for ${nounFor(spec.kinds)}: ${asked(spec)}`,
    '',
    'Candidates:',
    ...candidates.map((one, index) => `${index + 1}. ${one.title}${one.year ? ` (${one.year})` : ''}${receivedAs(one)}: ${one.reason || ''}`),
    '',
    'Order them best match first for this exact request. Put every number in exactly one of the two lists.',
    'Between titles that fit equally well, put the one viewers liked more, and more of them rated, first. If the request sets a bar for scores or for how well known a title is, hold every title to it.',
    'Drop only what clearly misses the request; a pick that fits a little less goes lower, not out.',
    'Keep a lively mix near the top.',
    'JSON only: {"order":[numbers],"dropped":[numbers]}',
  );
}

export function newReleasesAngle(): Angle {
  const year = new Date().getFullYear();
  return { label: 'New releases', brief: `Released in ${year - 1} or ${year}`, since: year - 1 };
}

export function newReleasesQuestion(spec: PickRequest): string {
  const year = new Date().getFullYear();
  return `Which ${nounFor(spec.kinds)} released in ${year - 1} or ${year} suit this request: ${asked(spec)}\nGive up to 20, one a line, as title (year): one short sentence.`;
}
