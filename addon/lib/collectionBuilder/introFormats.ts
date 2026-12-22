// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

/** Clips a configuration has apps play before a film, picked for the picture and sound of the version about to play. */

export type IntroKind = 'picture' | 'sound' | 'fallback';

export interface IntroClip {
  /** 30 lowercase hex digits, fixed when the clip is added. */
  id: string;
  url: string;
  name?: string;
  kind: IntroKind;
  /** A key of INTRO_FORMATS of the clip's kind. Fallback clips have none. */
  format?: string;
  /** The speaker layout a sound clip is mixed for. Any when unset. */
  channels?: number;
}

export interface IntroFormat {
  key: string;
  kind: 'picture' | 'sound';
  label: string;
  /** The label on a clip's chip. */
  short: string;
  /** Matches a file name, separators read as spaces, that says it is this format. */
  spotted: RegExp;
  /** Formats a version in this one takes a clip of when it has none of its own, nearest first. */
  alsoPlays?: string[];
}

// Listed in preference order: a version that is several of these takes the first one with a clip.
export const INTRO_FORMATS: IntroFormat[] = [
  { key: '3d-sbs', kind: 'picture', label: '3D side by side', short: '3D SBS', spotted: /\b3d\b.*\bh?sbs\b|\bh?sbs\b.*\b3d\b/i },
  { key: '3d-ou', kind: 'picture', label: '3D over-under', short: '3D OU', spotted: /\b3d\b.*\bh?ou\b|\bh?ou\b.*\b3d\b/i },
  { key: '3d', kind: 'picture', label: '3D, other layouts', short: '3D', spotted: /\b3d\b/i },
  { key: 'imax', kind: 'picture', label: 'IMAX', short: 'IMAX', spotted: /\bimax\b/i },
  { key: 'dv', kind: 'picture', label: 'Dolby Vision', short: 'Dolby Vision', spotted: /\b(dovi|dv|dolby ?vision)\b/i, alsoPlays: ['hdr10'] },
  { key: 'hdr10plus', kind: 'picture', label: 'HDR10+', short: 'HDR10+', spotted: /\bhdr10(\+|plus\b)/i, alsoPlays: ['hdr10'] },
  { key: 'hdr10', kind: 'picture', label: 'HDR10', short: 'HDR10', spotted: /\bhdr(10)?\b/i },
  { key: 'hlg', kind: 'picture', label: 'HLG', short: 'HLG', spotted: /\bhlg\b/i },
  { key: 'truehd-atmos', kind: 'sound', label: 'Dolby Atmos (TrueHD)', short: 'TrueHD Atmos', spotted: /\batmos\b.*\btrue ?hd\b|\btrue ?hd\b.*\batmos\b/i, alsoPlays: ['truehd'] },
  { key: 'eac3-atmos', kind: 'sound', label: 'Dolby Atmos (Dolby Digital Plus)', short: 'DD+ Atmos', spotted: /\batmos\b.*\b(e ?ac3|ddp|dd\+)|\b(e ?ac3|ddp|dd\+).*\batmos\b/i, alsoPlays: ['eac3'] },
  { key: 'dtsx', kind: 'sound', label: 'DTS:X', short: 'DTS:X', spotted: /\bdts ?:? ?x\b/i, alsoPlays: ['dtshd-ma', 'dts'] },
  { key: 'truehd', kind: 'sound', label: 'Dolby TrueHD', short: 'TrueHD', spotted: /\btrue ?hd\b/i },
  { key: 'dtshd-ma', kind: 'sound', label: 'DTS-HD Master Audio', short: 'DTS-HD MA', spotted: /\bdts ?hd\b|\bmaster audio\b/i, alsoPlays: ['dts'] },
  { key: 'dts', kind: 'sound', label: 'DTS', short: 'DTS', spotted: /\bdts\b/i },
  { key: 'eac3', kind: 'sound', label: 'Dolby Digital Plus', short: 'DD+', spotted: /\b(e ?ac3|ddp)\b|\bdd\+|\bdolby digital plus\b/i, alsoPlays: ['ac3'] },
  { key: 'ac3', kind: 'sound', label: 'Dolby Digital', short: 'Dolby Digital', spotted: /\b(ac3|dd)\b|\bdolby digital\b/i },
  { key: 'pcm', kind: 'sound', label: 'PCM', short: 'PCM', spotted: /\bl?pcm\b/i },
];

export const INTRO_CHANNELS: Array<[number, string]> = [[8, '7.1'], [6, '5.1'], [2, '2.0']];

const FORMAT_BY_KEY = new Map(INTRO_FORMATS.map((format) => [format.key, format]));
const CLIP_ID = /^[0-9a-f]{30}$/;

export function newIntroClipId(): string {
  const bytes = new Uint8Array(15);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function introFormatsOf(kind: IntroKind): IntroFormat[] {
  return INTRO_FORMATS.filter((format) => format.kind === kind);
}

export function introFormat(key: string | undefined): IntroFormat | undefined {
  return key ? FORMAT_BY_KEY.get(key) : undefined;
}

/** A clip's file name without its folder or extension, or the link itself when it has none. */
export function introFileName(url: string): string {
  try {
    const last = new URL(url.trim()).pathname.split('/').filter(Boolean).pop() ?? '';
    return decodeURIComponent(last) || url.trim();
  } catch {
    return url.trim();
  }
}

// Words in a file name that describe a format, left out of the name read from it.
const FORMAT_WORDS = /\b(atmos|true ?hd|e?ac3|ddp?\+?|dts ?:? ?x|dts|hd|ma|master audio|dolby|digital|plus|vision|dovi|dv|hdr(10)?\+?|hdr10plus|hlg|imax|3d|h?sbs|h?ou|l?pcm|[0-9]{3,4}p|4k|uhd|[0-9][ .][0-9]|default|fallback)\b/gi;

export interface IntroGuess {
  kind: IntroKind;
  format?: string;
  channels?: number;
  name?: string;
}

/**
 * What a clip's file name says it is: a picture format before a sound one, since
 * a clip made for a picture format carries a sound track too. Null when it says nothing.
 */
export function guessIntroClip(url: string): IntroGuess | null {
  const stem = introFileName(url).replace(/\.[a-z0-9]{2,4}$/i, '');
  const words = ` ${stem.replace(/[_-]+/g, ' ')} `;
  const layout = words.match(/\b([257])[ .]([01])\b/);
  const channels = layout ? INTRO_CHANNELS.find(([, label]) => label === `${layout[1]}.${layout[2]}`)?.[0] : undefined;
  const leftover = words.replace(FORMAT_WORDS, ' ').replace(/(^|\s)[^\p{L}\p{N}]+(?=\s|$)/gu, ' ').replace(/\s+/g, ' ').trim();
  const name = leftover ? leftover.slice(0, 80) : undefined;
  const format = introFormatsOf('picture').find((f) => f.spotted.test(words)) ?? introFormatsOf('sound').find((f) => f.spotted.test(words));
  if (format) {
    return { kind: format.kind, format: format.key, ...(format.kind === 'sound' && channels ? { channels } : {}), ...(name ? { name } : {}) };
  }
  if (/\b(default|fallback)\b/i.test(words)) return { kind: 'fallback', ...(name ? { name } : {}) };
  return null;
}

function playableUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The clips a configuration keeps that can be played, at most `max`. */
export function introClips(raw: unknown, max: number): IntroClip[] {
  if (!Array.isArray(raw)) return [];
  const clips: IntroClip[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (clips.length >= max) break;
    const id = typeof entry?.id === 'string' ? entry.id.toLowerCase() : '';
    const url = playableUrl(entry?.url);
    const kind: IntroKind | null = entry?.kind === 'picture' || entry?.kind === 'sound' || entry?.kind === 'fallback' ? entry.kind : null;
    if (!CLIP_ID.test(id) || seen.has(id) || !url || !kind) continue;
    const format = kind === 'fallback' ? undefined : FORMAT_BY_KEY.get(String(entry?.format ?? ''));
    if (kind !== 'fallback' && format?.kind !== kind) continue;
    const channels = kind === 'sound' && INTRO_CHANNELS.some(([n]) => n === entry?.channels) ? Number(entry.channels) : undefined;
    const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 80) : undefined;
    seen.add(id);
    clips.push({ id, url, kind, ...(name ? { name } : {}), ...(format ? { format: format.key } : {}), ...(channels ? { channels } : {}) });
  }
  return clips;
}

export interface VersionFormats {
  /** Picture format keys the version is, in INTRO_FORMATS order. */
  picture: string[];
  sound: string | null;
  channels: number | null;
}

function threeDOf(layout: unknown, tags: string[]): string | null {
  const reported = String(layout ?? '');
  if (reported) return /sidebyside/i.test(reported) ? '3d-sbs' : /topandbottom|overunder/i.test(reported) ? '3d-ou' : '3d';
  if (tags.some((t) => /^h-?sbs$/i.test(t))) return '3d-sbs';
  if (tags.some((t) => /^h-?ou$/i.test(t))) return '3d-ou';
  return tags.some((t) => /^3d$/i.test(t)) ? '3d' : null;
}

function rangeOf(rangeType: string): string | null {
  if (/^dovi/i.test(rangeType)) return 'dv';
  if (/^hdr10plus$/i.test(rangeType)) return 'hdr10plus';
  if (/^hdr10$/i.test(rangeType)) return 'hdr10';
  if (/^hlg$/i.test(rangeType)) return 'hlg';
  return null;
}

function soundOf(stream: any): string | null {
  if (!stream) return null;
  const codec = String(stream.Codec ?? '').toLowerCase();
  const described = `${stream.Profile ?? ''} ${stream.Title ?? ''} ${stream.DisplayTitle ?? ''}`;
  const atmos = /atmos/i.test(described);
  if (codec === 'truehd') return atmos ? 'truehd-atmos' : 'truehd';
  if (codec === 'eac3') return atmos ? 'eac3-atmos' : 'eac3';
  if (codec === 'dts' || codec === 'dca') {
    if (/dts[:-]?x\b/i.test(described)) return 'dtsx';
    return /hd[ -]?ma\b|master audio/i.test(described) ? 'dtshd-ma' : 'dts';
  }
  if (codec === 'ac3') return 'ac3';
  return /^(l?pcm|pcm_)/.test(codec) ? 'pcm' : null;
}

/**
 * The formats a media source is, read the way a server reports them: the video
 * stream's range type and the default audio stream's codec, profile and channels.
 * `visualTags` are the release's own tags, which carry 3D and IMAX.
 */
export function versionFormats(source: any, visualTags: string[] = []): VersionFormats {
  const streams: any[] = Array.isArray(source?.MediaStreams) ? source.MediaStreams : [];
  const video = streams.find((s) => s?.Type === 'Video');
  const audio = streams.filter((s) => s?.Type === 'Audio');
  const main = audio.find((s) => s.Index === source?.DefaultAudioStreamIndex) ?? audio.find((s) => s.IsDefault) ?? audio[0];
  const found = new Set<string>();
  const threeD = threeDOf(source?.Video3DFormat, visualTags);
  if (threeD) found.add(threeD);
  if (visualTags.some((t) => /^imax$/i.test(t))) found.add('imax');
  const range = rangeOf(String(video?.VideoRangeType ?? ''));
  if (range) found.add(range);
  const channels = Number(main?.Channels);
  return {
    picture: INTRO_FORMATS.filter((f) => f.kind === 'picture' && found.has(f.key)).map((f) => f.key),
    sound: soundOf(main),
    channels: Number.isFinite(channels) && channels > 0 ? channels : null,
  };
}

function withNearest(keys: string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    for (const k of [key, ...(FORMAT_BY_KEY.get(key)?.alsoPlays ?? [])]) if (!out.includes(k)) out.push(k);
  }
  return out;
}

// A clip mixed for the version's layout first, then one for any layout, then the nearest smaller, then the nearest larger.
function layoutFit(clip: IntroClip, channels: number | null): number {
  if (!clip.channels || !channels) return clip.channels ? 1 : 0.5;
  if (clip.channels === channels) return 0;
  return clip.channels < channels ? 2 + (channels - clip.channels) : 100 + (clip.channels - channels);
}

function bestClip(clips: IntroClip[], kind: 'picture' | 'sound', keys: string[], channels: number | null): IntroClip | null {
  for (const key of withNearest(keys)) {
    const fits = clips.filter((c) => c.kind === kind && c.format === key);
    if (!fits.length) continue;
    if (kind === 'picture') return fits[0];
    return fits.reduce((best, c) => (layoutFit(c, channels) < layoutFit(best, channels) ? c : best));
  }
  return null;
}

/**
 * At most one picture clip and one sound clip for the version, in that order.
 * With no match, or no version to go by, the first fallback clip.
 */
export function pickIntros(clips: IntroClip[], formats: VersionFormats | null): IntroClip[] {
  const picked = formats
    ? [bestClip(clips, 'picture', formats.picture, null), formats.sound ? bestClip(clips, 'sound', [formats.sound], formats.channels) : null]
        .filter((c): c is IntroClip => c !== null)
    : [];
  if (picked.length) return picked;
  const fallback = clips.find((c) => c.kind === 'fallback');
  return fallback ? [fallback] : [];
}
