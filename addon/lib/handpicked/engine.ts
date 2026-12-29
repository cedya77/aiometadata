// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { mapWithConcurrency } from '../../utils/concurrency';
import { comparable } from '../../utils/titleMatch';
import { rowKind, type WatchedRow } from '../../utils/recommendations/history';
import { readKnown, readTaste } from './people';
import { createAsker, keysFor, modelChain, type AiKeys, type Asker } from './models';
import { PICK_SYSTEM, anglesPrompt, newReleasesAngle, newReleasesQuestion, orderPrompt, picksPrompt, tasteText, tastesText, type PickContext } from './prompts';
import { resolvePick } from './resolve';
import { readMarks } from './store';
import { WEB_OFF, WEB_PROVIDER, WELL_LIKED, keysOf, peopleOf, titleKey, type Angle, type Renown, type PickRequest, type PickedTitle } from './types';

const logger = consola.withTag('Handpicked');

const TOKENS_PER_PICK = 90;

export type BuildStage = 'reading' | 'angles' | 'choosing' | 'ordering' | 'posters';

export interface Progress {
  stage(stage: BuildStage): void;
  angles(angles: Angle[]): void;
  found(angle: number, titles: PickedTitle[]): void;
  cancelled(): boolean;
}

export interface Built {
  name: string;
  angles: Angle[];
  suggestions: string[];
  picks: PickedTitle[];
  seconds: number;
  cost: number;
}

function parseObject(raw: string): any {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  try {
    return start >= 0 && end > start ? JSON.parse(raw.slice(start, end + 1)) : null;
  } catch {
    return null;
  }
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

async function findAngles(asker: Asker, spec: PickRequest, language: string): Promise<{ name: string; angles: Angle[]; suggestions: string[]; wellLiked: boolean }> {
  const prompt = anglesPrompt(spec, envInt('HANDPICKED_ANGLES', 5, 1), language);
  const read = async () => {
    const plan = parseObject(await asker.ask(prompt));
    return Array.isArray(plan?.angles) && plan.angles.length ? plan : null;
  };
  const parsed = await read() ?? await read();
  if (!parsed) logger.warn('The request could not be split into sides, so it is searched as a whole');
  const angles = (parsed?.angles ?? [])
    .map((one: any) => ({ label: text(one?.label, 40), brief: text(one?.brief, 160) }))
    .filter((one: Angle) => one.brief)
    .map((one: Angle) => ({ label: one.label || one.brief, brief: one.brief }))
    .slice(0, envInt('HANDPICKED_ANGLES', 5, 1));
  return {
    name: text(parsed?.name, 80),
    angles: angles.length ? angles : [{ label: 'Best matches', brief: 'The best matches for the whole request' }],
    suggestions: (Array.isArray(parsed?.suggestions) ? parsed.suggestions : []).map((one: any) => text(one, 60)).filter(Boolean).slice(0, 3),
    wellLiked: parsed?.wellLiked === true,
  };
}

async function searchNew(asker: Asker, spec: PickRequest, config: any): Promise<string> {
  const { chosenWebSearch, webContext }: any = require('../../utils/webSearch');
  const { source } = spec.web === WEB_PROVIDER ? { source: null } : chosenWebSearch(config, spec.web);
  const year = new Date().getFullYear();
  if (source) return (await webContext(source, `new ${spec.kinds.join(' ')} releases ${year}: ${spec.request.slice(0, 200)}`)).text;
  if (spec.web !== WEB_PROVIDER) return '';
  return (await asker.ask(newReleasesQuestion(spec), { search: true, maxTokens: 2048 }).catch(() => '')).slice(0, 6000);
}

/** IMDb counts an audience many times the size of TMDB's, so a title only TMDB knows is held to a tenth. */
function knownEnough(title: PickedTitle, renown: Renown): boolean {
  const floor = renown === 'any' ? 0 : renown === 'popular' ? envInt('HANDPICKED_POPULAR_VOTES', 25_000, 0) : envInt('HANDPICKED_MIN_VOTES', 100, 0);
  if (!floor || !Number.isFinite(title.votes)) return true;
  return title.votes! >= (title.votesFrom === 'imdb' ? floor : floor / 10);
}

/** A first round that fills less of a list than this gets a second one. */
const SHORT = 0.75;

/** A title nobody has rated yet passes, as a new release would otherwise never get in. */
function likedEnough(title: PickedTitle, minScore: number): boolean {
  return !title.score || title.score >= minScore;
}

export async function pickTitles(options: {
  config: any;
  userUUID: string;
  spec: PickRequest;
  /** Which version of the list: one person's, or everyone's together. */
  version: string;
  keys?: AiKeys;
  /** On the list already, so not to be picked again. */
  held?: PickedTitle[];
  limit: number;
  progress: Progress;
}): Promise<Built> {
  const { config, userUUID, spec, held = [], limit, progress } = options;
  const { genreLists, parsePicks, languageName }: any = require('../../utils/recommendations/rank');
  const { reasonLanguage }: any = require('../../utils/recommendations/provider');
  const { attachRatings }: any = require('../../utils/recommendations/enrich');

  const chain = modelChain(config, spec, keysFor(config, options.keys));
  if (!chain.length) throw new Error('No AI key is set. Add a Gemini or OpenRouter key first.');
  const asker = createAsker(chain, spec.thinking, progress.cancelled);
  const started = Date.now();
  const tag = reasonLanguage(config);
  const language = tag ? languageName(tag) : '';

  const people = peopleOf(spec, options.version);
  progress.stage('reading');
  const readings = Promise.all([
    readKnown(config, userUUID, people),
    spec.useTaste ? Promise.all(people.map((person) => readTaste(config, userUUID, person, spec).then(tasteText))) : Promise.resolve([]),
    readMarks(userUUID, people).catch(() => []),
    genreLists(config),
  ]);
  const { wellLiked, ...plan } = await findAngles(asker, spec, language);
  if (spec.web !== WEB_OFF) plan.angles.push(newReleasesAngle());
  const [known, tastes, marks, genres] = await readings;
  const minScore = spec.minScore ?? (wellLiked ? WELL_LIKED : 0);
  progress.stage('choosing');
  progress.angles(plan.angles);

  const recentFirst = (a: WatchedRow, b: WatchedRow) => String(b.watchedAt || '').localeCompare(String(a.watchedAt || ''));
  const own = known.rows.filter((row) => (spec.kinds as string[]).includes(rowKind(row)) && row.title).sort(recentFirst);
  const named = (row: { title: string; year?: number | null }) => (row.year ? `${row.title} (${row.year})` : row.title);
  const context: PickContext = {
    people: people.length,
    taste: tastesText(tastes),
    watched: spec.skipSeen ? own.slice(0, envInt('RECOMMENDATION_EXCLUDE_MAX', 400, 0)).map(named) : [],
    excluded: [...marks, ...held].slice(0, 300).map(named),
    perAngle: envInt('HANDPICKED_PER_ANGLE', 15, 1),
    minScore,
    language,
  };

  const markedKeys = new Set(marks.map((mark) => mark.title_key));
  const taken = new Set(held.flatMap(keysOf));
  const wanted = (hit: any): boolean => (hit.anime ? spec.kinds.includes('anime') : spec.kinds.includes(hit.kind));
  const candidates: PickedTitle[] = [];
  const seenNames = new Set<string>();
  const dropped = { unknown: 0, kind: 0, watched: 0, repeated: 0, obscure: 0, disliked: 0 };
  const dislikedNames: string[] = [];
  let failure: any = null;

  const searchSide = async (index: number, context: PickContext, web = '', most = Infinity): Promise<void> => {
    let picks: any[] = [];
    try {
      const reply = await asker.ask(picksPrompt(spec, plan.angles[index], context, web), { system: PICK_SYSTEM, maxTokens: context.perAngle * TOKENS_PER_PICK + 512 });
      picks = parsePicks(reply).slice(0, context.perAngle);
    } catch (error: any) {
      failure = error;
    }
    const { since = 0 } = plan.angles[index];
    const fresh = picks.filter((pick) => {
      if (pick.year && pick.year < since) return false;
      const id = `${comparable(pick.title)}|${pick.year ?? ''}`;
      if (seenNames.has(id)) return false;
      seenNames.add(id);
      return true;
    });
    const hits = (await mapWithConcurrency(fresh, 6, (pick) => resolvePick(pick, config, genres))).filter(Boolean) as any[];
    dropped.unknown += fresh.length - hits.length;
    const kept = hits.filter((hit) => wanted(hit) || (dropped.kind++, false));
    await attachRatings(kept, config).catch(() => undefined);
    const found: PickedTitle[] = [];
    for (const hit of kept) {
      if (found.length >= most) break;
      const title: PickedTitle = {
        tmdbId: hit.tmdbId, imdbId: hit.imdbId || undefined, kind: hit.kind, title: hit.title, year: hit.year,
        reason: hit.reason, fit: hit.fit, angle: index, votes: hit.votes, score: hit.score, votesFrom: hit.votesFrom, poster: hit.poster,
      };
      if (title.year && title.year < since) continue;
      const ids = keysOf(title);
      if ((spec.skipSeen && ids.some((key) => known.keys.has(key))) || markedKeys.has(titleKey(title))) { dropped.watched += 1; continue; }
      if (ids.some((key) => taken.has(key))) { dropped.repeated += 1; continue; }
      if (!knownEnough(title, spec.renown)) { dropped.obscure += 1; continue; }
      if (!likedEnough(title, minScore)) { dropped.disliked += 1; dislikedNames.push(named(title)); continue; }
      for (const key of ids) taken.add(key);
      candidates.push(title);
      found.push(title);
    }
    progress.found(index, found);
  };
  await Promise.all(plan.angles.map(async (_, index) => {
    const web = spec.web !== WEB_OFF && index === plan.angles.length - 1 ? await searchNew(asker, spec, config).catch(() => '') : '';
    await searchSide(index, context, web);
  }));

  // A short list, or one the score took titles out of, is searched once more: a few from every side, so none of them takes over.
  const room = limit - candidates.length;
  const missing = candidates.length < limit * SHORT ? room : Math.min(room, dropped.disliked);
  const sides = [...new Set(candidates.map((title) => title.angle))];
  if (missing > 0 && sides.length && !progress.cancelled()) {
    const most = Math.ceil(missing / sides.length) + 1;
    const again = { ...context, perAngle: Math.min(context.perAngle, most * 2), excluded: [...candidates.map(named), ...dislikedNames, ...context.excluded] };
    await Promise.all(sides.map((index) => searchSide(index, again, '', most)));
  }
  if (progress.cancelled()) throw new Error('Cancelled');
  if (!candidates.length && failure) throw failure;

  candidates.sort((a, b) => (b.fit ?? 0) - (a.fit ?? 0));
  progress.stage('ordering');
  const picks = (await arrange(asker, spec, candidates)).slice(0, limit);
  const { provider, model, calls, cost } = asker.state();
  const seconds = (Date.now() - started) / 1000;
  logger.info(
    `${userUUID}: ${picks.length} titles from ${candidates.length} over ${plan.angles.length} sides `
    + `(${dropped.unknown} not found, ${dropped.kind} wrong kind, ${dropped.watched} seen, ${dropped.repeated} repeated, ${dropped.obscure} barely known, ${dropped.disliked} scored too low) `
    + `in ${seconds.toFixed(1)}s, ${calls} calls${cost ? `, $${cost.toFixed(4)}` : ''} [${provider}/${model}]`,
  );
  return { ...plan, picks, seconds: Math.round(seconds), cost };
}

/** A title the model names in neither list is kept, after the ones it placed. */
async function arrange(asker: Asker, spec: PickRequest, candidates: PickedTitle[]): Promise<PickedTitle[]> {
  if (candidates.length < 3) return candidates;
  const parsed = await asker.ask(orderPrompt(spec, candidates), { maxTokens: candidates.length * 12 + 512 }).then(parseObject).catch((error: any) => {
    logger.warn(`Could not order the titles, so the best scored lead: ${error?.message || error}`);
    return null;
  });
  const numbers = (value: unknown): number[] => (Array.isArray(value) ? value : []).map((n) => Number(n) - 1).filter((n) => Number.isInteger(n) && n >= 0 && n < candidates.length);
  const order = [...new Set(numbers(parsed?.order))];
  if (!order.length) return candidates;
  const placed = new Set([...order, ...numbers(parsed?.dropped)]);
  return [...order, ...candidates.map((_, index) => index).filter((index) => !placed.has(index))].map((index) => candidates[index]);
}

