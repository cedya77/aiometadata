// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

export interface PackFile {
  name: string;
  size: number;
}

export interface EpisodeTarget {
  season: number | null;
  episode: number;
  /** Its place among the show's regular episodes, as anime packs number them. */
  absolute: number | null;
}

const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|webm|ts|m2ts|mpg|mpeg|flv|ogm|iso)$/i;
const EXTRA = /(^|[\s._\-\[(])(sample|trailer|featurette|ncop|nced|creditless)([\s._\-\])]|$)/i;

// Resolutions, years, codecs, checksums and versions read as numbers too.
const NOISE = /\b\d{3,4}[pi]\b|\b(19|20)\d{2}\b|\b[xh]\.?26[45]\b|\b(10|8)-?bit\b|\[[0-9a-f]{8}\]|\b(aac|ac3|dts|ddp?|flac|opus)[\s.]?\d\.\d\b|\b\d\.\d\b/gi;

const basename = (name: string): string => name.split(/[\\/]/).pop() ?? name;

type Numbering = { season: number; from: number; to: number } | { absolute: number } | null;

function numberingOf(name: string): Numbering {
  const text = basename(name).replace(VIDEO, '');
  const marked = /\bS(\d{1,2})[\s._-]*E(\d{1,4})(?:[\s._-]*(?:-[\s._-]*)?E?(\d{1,4}))?\b/i.exec(text);
  if (marked) {
    const from = Number(marked[2]);
    const to = marked[3] ? Number(marked[3]) : from;
    return { season: Number(marked[1]), from, to: to >= from ? to : from };
  }
  const crossed = /\b(\d{1,2})x(\d{2,3})\b/i.exec(text);
  if (crossed) return { season: Number(crossed[1]), from: Number(crossed[2]), to: Number(crossed[2]) };

  const clean = text.replace(NOISE, ' ');
  const named = /\b(?:e|ep|episode)[\s._-]*(\d{1,4})\b/i.exec(clean) ?? /(?:^|\s)-\s+(\d{1,4})(?:v\d)?(?=[\s._\-\[(]|$)/.exec(clean) ?? /#(\d{1,4})\b/.exec(clean);
  return named ? { absolute: Number(named[1]) } : null;
}

const largest = <T extends { size: number }>(files: T[]): T => files.reduce((best, file) => (file.size > best.size ? file : best));

/**
 * The pack file holding the episode, the largest where several do, or null when no name says.
 * Bare numbers count across the show when the pack runs past the episode's place in it.
 */
export function episodeFileIndex(files: PackFile[], target: EpisodeTarget): number | null {
  const numbered = files
    .map((file, index) => ({ ...file, index, numbering: numberingOf(file.name) }))
    .filter((file) => VIDEO.test(file.name) && !EXTRA.test(basename(file.name)));

  const marked = numbered.filter(({ numbering }) => numbering && 'season' in numbering
    && (target.season === null || numbering.season === target.season)
    && target.episode >= numbering.from && target.episode <= numbering.to);
  if (marked.length) return largest(marked).index;

  const bare = numbered.flatMap((file) => (file.numbering && 'absolute' in file.numbering ? [{ ...file, number: file.numbering.absolute }] : []));
  const highest = Math.max(0, ...bare.map((file) => file.number));
  const wanted = target.absolute !== null && highest >= target.absolute ? target.absolute : target.episode;
  const hits = bare.filter((file) => file.number === wanted);
  return hits.length ? largest(hits).index : null;
}

/** The episode's place among the regular episodes, in season and episode order. */
export function absoluteNumberOf(videos: any[], season: number | null, episode: number): number | null {
  if (season === null || season < 1) return null;
  const regular = videos
    .filter((video) => Number.isInteger(video?.season) && video.season > 0 && Number.isInteger(video?.episode))
    .sort((a, b) => a.season - b.season || a.episode - b.episode);
  const at = regular.findIndex((video) => video.season === season && video.episode === episode);
  return at >= 0 ? at + 1 : null;
}
