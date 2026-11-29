// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
export type Ref = { season: number; episode: number };
export type OurEpisode = { number: number; name: string | null; airsAt: number | null };
export type TheirEpisode = { season: number; number: number; title: string | null; airedAt: number | null; sends: Ref; norm: string; words: Set<string> };
// "kept" is a special sent as it is numbered here, with no choice saved; "film" one sent as a film by its own match.
export type Status = "same" | "part" | "close" | "shift" | "number" | "missing" | "none" | "later" | "chosen" | "kept" | "film";
export type Row = { key: string; ours: OurEpisode; target: TheirEpisode | null; status: Status; part: number };
export type SeasonPlan = { season: number; theirs: number; rows: Row[] };

export const LOOK: ReadonlySet<Status> = new Set(["close", "shift", "missing"]);
export const GUESSED: ReadonlySet<Status> = new Set(["close", "shift", "missing", "number"]);
const STOP = new Set(["the", "a", "an", "and", "of"]);
export const keyOf = (season: number, episode: number) => `${season}:${episode}`;
export const sentKey = (target: TheirEpisode) => keyOf(target.sends.season, target.sends.episode);
export const seasonName = (season: number) => (season === 0 ? "Specials" : `Season ${season}`);

const unmarked = (title: string | null | undefined) => String(title ?? "").replace(/^\s*\[(?:filler|mixed|recap)\]\s*/i, "");

export function norm(title: string | null | undefined): string {
  return unmarked(title)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\((?:\d+|part \d+|pt\.? ?\d+)\)/g, " ")
    .replace(/[,:-]?\s*(?:part|pt\.?)\s*(?:\d+|one|two|three|i{1,3})\s*$/, " ")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(?:the|a|an) /, "");
}

const generic = (normed: string) => !normed || /^(?:episode|ep|chapter)? ?\d+$|^(?:tba|tbd)$/.test(normed);
export const wordsOf = (normed: string) => new Set(normed.split(" ").filter((word) => word && !STOP.has(word)));

function closeness(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export function planSeason(season: number, episodes: OurEpisode[], theirs: TheirEpisode[], numbers: number[], prefer: number | undefined, chosen: Record<string, Ref | null>, held: Record<string, Ref | null> | null, now: number): SeasonPlan {
  const find = (ref: Ref | null) => (ref ? theirs.find((t) => t.season === ref.season && t.number === ref.episode) ?? null : null);
  const named = episodes.map((episode) => ({ episode, normed: norm(episode.name) }));
  let linked = prefer;
  if (linked === undefined) {
    const votes = new Map<number, number>();
    for (const { normed } of named) {
      if (generic(normed)) continue;
      for (const t of theirs) if (t.norm === normed) votes.set(t.season, (votes.get(t.season) ?? 0) + 1);
    }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1] || Math.abs(a[0] - season) - Math.abs(b[0] - season))[0];
    linked = best ? best[0] : numbers.includes(season) ? season : numbers.find((number) => number > 0) ?? numbers[0] ?? season;
  }
  const inLinked = theirs.filter((t) => t.season === linked);
  const byNumber = new Map(inLinked.map((t) => [t.number, t]));
  const titled = (list: TheirEpisode[]) => {
    const out = new Map<string, TheirEpisode[]>();
    for (const t of list) out.set(t.norm, [...(out.get(t.norm) ?? []), t]);
    return out;
  };
  const ownTitles = titled(inLinked);
  const allTitles = titled(theirs);
  const rows: Row[] = [];
  const claimed = new Set<TheirEpisode>();
  const raw = (value: string | null | undefined) => unmarked(value).trim().toLowerCase();
  let last: { ours: number; target: TheirEpisode } | null = null;
  for (const { episode, normed } of named) {
    const key = keyOf(season, episode.number);
    let target: TheirEpisode | null = null;
    let status: Status;
    const expected: Ref = last ? { season: last.target.season, episode: last.target.number + (episode.number - last.ours) } : { season: linked, episode: episode.number };
    if (key in chosen) {
      target = find(chosen[key]);
      status = chosen[key] ? "chosen" : "none";
    } else if (held && key in held && prefer === undefined) {
      target = find(held[key]);
      // A held episode the tracker no longer lists is looked at again, not saved as one to leave unsent.
      status = held[key] ? (target ? (target.norm === normed ? "same" : "chosen") : "missing") : "none";
    } else {
      const own = generic(normed) ? [] : ownTitles.get(normed) ?? [];
      const elsewhere = own.length || generic(normed) || prefer !== undefined ? [] : allTitles.get(normed) ?? [];
      const nearest = (list: TheirEpisode[]) => [...list].sort((a, b) => Math.abs(a.number - expected.episode) - Math.abs(b.number - expected.episode))[0] ?? null;
      const free = own.filter((t) => !claimed.has(t));
      const exact = own.length
        ? free.find((t) => raw(t.title) === raw(episode.name)) ?? nearest(free) ?? nearest(own)
        : elsewhere.length === 1 ? elsewhere[0] : null;
      if (exact) {
        target = exact;
        status = "same";
      } else {
        const words = wordsOf(normed);
        const near = generic(normed) || expected.season !== linked ? null : [-3, -2, -1, 0, 1, 2, 3]
          .map((step) => byNumber.get(expected.episode + step))
          .filter((t): t is TheirEpisode => Boolean(t))
          .map((t) => ({ t, score: closeness(words, t.words), gap: Math.abs(t.number - expected.episode) }))
          .filter((entry) => entry.score >= 0.6)
          .sort((a, b) => b.score - a.score || a.gap - b.gap)[0];
        const shifted = find(expected);
        if (near) {
          target = near.t;
          status = "close";
        } else if (shifted) {
          target = shifted;
          status = generic(normed) || generic(shifted.norm) ? "number" : "shift";
        } else {
          status = episode.airsAt === null || episode.airsAt > now ? "later" : "missing";
        }
      }
    }
    if (target) {
      last = { ours: episode.number, target };
      claimed.add(target);
    }
    rows.push({ key, ours: episode, target, status, part: 0 });
  }
  if (prefer === undefined && !rows.some((row) => row.status === "same" || row.status === "close")) {
    for (const row of rows) if (row.status === "shift") row.status = "number";
  }
  const sharing = new Map<string, Row[]>();
  for (const row of rows) if (row.target) sharing.set(sentKey(row.target), [...(sharing.get(sentKey(row.target)) ?? []), row]);
  for (const group of sharing.values()) {
    if (group.length < 2) continue;
    group.forEach((row, index) => {
      row.part = index + 1;
      if (row.status === "same") row.status = "part";
    });
  }
  return { season, theirs: linked, rows };
}

// A special is matched where a title says so or by hand; a guess by number could send it somewhere it never went before.
const SPECIAL_MATCHES: ReadonlySet<Status> = new Set(["same", "part", "close", "chosen", "none"]);

/**
 * Specials planned as a season, then every guess left as it is, and those sent as a film marked so. A title match
 * on an episode a season here already sends is a guess too, or the special would take that episode from it.
 */
export function planSpecials(plan: SeasonPlan, chosen: Record<string, Ref | null>, films: Record<string, string>, taken: ReadonlySet<string> = new Set()): SeasonPlan {
  return {
    ...plan,
    rows: plan.rows.map((row) => {
      if (row.key in films) return { ...row, target: null, status: "film" as const, part: 0 };
      if (row.key in chosen || (SPECIAL_MATCHES.has(row.status) && !(row.target && taken.has(sentKey(row.target))))) return row;
      return { ...row, target: null, status: "kept" as const, part: 0 };
    }),
  };
}

export function strayEpisodes(plans: SeasonPlan[], theirs: TheirEpisode[], now: number): Map<number, TheirEpisode[]> {
  const used = new Set<TheirEpisode>();
  const top = new Map<number, number>();
  for (const plan of plans) {
    for (const row of plan.rows) {
      if (!row.target) continue;
      used.add(row.target);
      top.set(row.target.season, Math.max(top.get(row.target.season) ?? 0, row.target.number));
    }
  }
  const out = new Map<number, TheirEpisode[]>();
  for (const season of new Set(plans.map((plan) => plan.theirs))) {
    out.set(season, theirs.filter((t) => t.season === season && !used.has(t) && (t.number <= (top.get(season) ?? 0) || (t.airedAt !== null && t.airedAt <= now))));
  }
  return out;
}

export function heldIn(theirs: TheirEpisode[], held: Record<string, Ref | null>): Record<string, Ref | null> {
  const out: Record<string, Ref | null> = {};
  for (const [key, ref] of Object.entries(held)) {
    if (!ref) {
      out[key] = null;
      continue;
    }
    const hits = theirs.filter((t) => t.sends.season === ref.season && t.sends.episode === ref.episode);
    const hit = hits.find((t) => keyOf(t.season, t.number) === key) ?? hits[0];
    if (hit) out[key] = { season: hit.season, episode: hit.number };
  }
  return out;
}

export function seasonLink(plan: SeasonPlan, theirs: TheirEpisode[]): { season: number; offset: number } {
  const rows = plan.rows
    .filter((row) => row.status !== "later" && row.target?.season === plan.theirs)
    .map((row) => ({ sends: (row.target as TheirEpisode).sends, number: row.ours.number }));
  const pool = rows.length ? rows : theirs.filter((t) => t.season === plan.theirs).map((t) => ({ sends: t.sends, number: t.number }));
  if (!pool.length) return { season: plan.theirs, offset: 0 };
  const votes = new Map<number, number>();
  for (const entry of pool) votes.set(entry.sends.season, (votes.get(entry.sends.season) ?? 0) + 1);
  const season = [...votes.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const inSeason = pool.filter((entry) => entry.sends.season === season);
  const anchor = rows.length ? inSeason[inSeason.length - 1] : inSeason[0];
  return { season, offset: anchor.sends.episode - anchor.number };
}

/** An episode as a match names it: a special by its number, an anime entry's episode by its own. */
export const episodeLabel = (episode: { season: number | null; episode: number | null }): string =>
  episode.season === 0 ? `Special ${episode.episode ?? "?"}` : episode.season === null ? `Episode ${episode.episode ?? "?"}` : `S${episode.season}E${episode.episode ?? "?"}`;
