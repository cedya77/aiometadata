// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { resolveLanguage } from './languageTags';

const ORIGINAL_LANGUAGE = 'OriginalLanguage';

const AUDIO_TYPES = ['main', 'description', 'commentary'] as const;
const SUBTITLE_TYPES = ['normal', 'sdh', 'forced', 'signs'] as const;

type AudioType = (typeof AUDIO_TYPES)[number];
type SubtitleType = (typeof SUBTITLE_TYPES)[number];
type SubtitleMode = 'Default' | 'Always' | 'OnlyForced' | 'None' | 'Smart';

export interface TrackPreferences {
  audioLanguages: string[];
  playDefaultAudioTrack: boolean;
  audioTypes: AudioType[];
  subtitleLanguages: string[];
  subtitleMode: SubtitleMode;
  subtitleTypes: SubtitleType[];
}

// A track read off a release name, whose index is not the file's. A symbol key never reaches the JSON sent.
export const GUESSED = Symbol('guessed');

const NO_LANGUAGE = new Set(['', 'und', 'mul', 'mis', 'zxx']);

export function languageOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = resolveLanguage(value)?.code ?? value.trim().toLowerCase();
  return NO_LANGUAGE.has(code) ? null : code;
}

const isOriginal = (value: string): boolean => value.trim().toLowerCase() === ORIGINAL_LANGUAGE.toLowerCase();

function languagesOf(list: unknown, single: unknown): string[] {
  const codes = (values: unknown[]) =>
    values.flatMap((value) => (typeof value === 'string' && isOriginal(value) ? ORIGINAL_LANGUAGE : languageOf(value) ?? []));
  const listed = Array.isArray(list) ? codes(list) : [];
  return listed.length ? listed : codes([single]);
}

function ranked<T extends string>(value: unknown, types: readonly T[]): T[] {
  const listed = (Array.isArray(value) ? value : []).flatMap((entry) => types.find((type) => type === String(entry).trim().toLowerCase()) ?? []);
  return [...new Set([...listed, ...types])];
}

export function trackPreferencesOf(stored: any, defaults: any): TrackPreferences {
  const modeOf = (value: unknown) => (Object.keys(SUBTITLE_MODES) as SubtitleMode[]).find((mode) => mode.toLowerCase() === String(value).toLowerCase());
  return {
    audioLanguages: languagesOf(stored?.AudioLanguages, stored?.AudioLanguagePreference),
    playDefaultAudioTrack: typeof stored?.PlayDefaultAudioTrack === 'boolean' ? stored.PlayDefaultAudioTrack : defaults.PlayDefaultAudioTrack,
    audioTypes: ranked(stored?.AudioTypes, AUDIO_TYPES),
    subtitleLanguages: languagesOf(stored?.SubtitleLanguages, stored?.SubtitleLanguagePreference),
    subtitleMode: modeOf(stored?.SubtitleMode) ?? defaults.SubtitleMode,
    subtitleTypes: ranked(stored?.SubtitleTypes, SUBTITLE_TYPES),
  };
}

export const usesOriginalLanguage = (preferences: TrackPreferences): boolean =>
  preferences.audioLanguages.includes(ORIGINAL_LANGUAGE) || preferences.subtitleMode === 'Smart';

function sorted<T>(tracks: T[], ...keys: Array<(track: T) => number>): T[] {
  return [...tracks].sort((a, b) => keys.reduce((order, key) => order || key(a) - key(b), 0));
}

const COMMENTARY = /\b[ck]omm?ent/i;
const DESCRIPTION = /\baudio[\s._-]?des[ck]ri|\bdescri(bed|ptive)\b|visually impaired|\bAD\b|\bDVS\b/i;

function audioTypeOf(track: any): AudioType {
  const title = String(track.Title ?? '');
  return COMMENTARY.test(title) ? 'commentary' : DESCRIPTION.test(title) ? 'description' : 'main';
}

export function defaultAudioIndex(streams: any[], preferences: TrackPreferences, original: string | null): number {
  const audio = streams.filter((stream) => stream.Type === 'Audio');
  const languages = preferences.audioLanguages
    .filter((language) => language === ORIGINAL_LANGUAGE || !preferences.playDefaultAudioTrack)
    .map((language) => (language === ORIGINAL_LANGUAGE ? languageOf(original) : language));
  const rank = (track: any) => {
    const language = track[GUESSED] ? null : languageOf(track.Language);
    return language ? languages.indexOf(language) : -1;
  };
  const [wanted] = sorted(
    audio.filter((track) => rank(track) >= 0),
    rank,
    (track) => preferences.audioTypes.indexOf(audioTypeOf(track)),
    (track) => (track.IsDefault ? 0 : 1)
  );
  return (wanted ?? audio.find((track) => track.IsDefault) ?? audio[0]).Index;
}

interface Subtitle {
  index: number;
  language: string | null;
  rank: number;
  type: SubtitleType;
  isDefault: boolean;
  isForced: boolean;
  isExternal: boolean;
}

const SIGNS = /^(?!.*\b(full|dialog)).*\b(signs?|songs)\b/i;
const FORCED = /\bforced\b/i;
const HEARING_IMPAIRED = /\b(sdh|cc)\b|hearing[\s._-]?impaired/i;

function subtitleOf(track: any, languages: string[], spoken: string | null): Subtitle {
  // An external track is titled after its release, whose words say nothing of the track.
  const title = track.IsExternal ? '' : String(track.Title ?? '');
  const language = languageOf(track.Language);
  const isForced = track.IsForced || FORCED.test(title);
  const strayForced = isForced && !track.IsDefault && language !== null && language !== spoken;
  return {
    index: track.Index,
    language,
    // With no language named, any of the file's own will do, but not an addon's or a forced one for other audio.
    rank: languages.length ? languages.indexOf(language ?? '') : track.IsExternal || strayForced ? -1 : 0,
    type: SIGNS.test(title) ? 'signs' : isForced ? 'forced' : track.IsHearingImpaired || HEARING_IMPAIRED.test(title) ? 'sdh' : 'normal',
    isDefault: track.IsDefault,
    isForced,
    isExternal: track.IsExternal,
  };
}

const fullTrack = (tracks: Subtitle[]): Subtitle | undefined =>
  tracks.find((track) => track.rank >= 0 && !track.isForced && track.type !== 'signs');

const forcedTrack = (tracks: Subtitle[]): Subtitle | undefined => {
  const forced = tracks.filter((track) => track.isForced);
  return forced.find((track) => track.rank >= 0) ?? forced.find((track) => !track.language && !track.isExternal);
};

const SUBTITLE_MODES: Record<SubtitleMode, (tracks: Subtitle[], foreignAudio: boolean) => Subtitle | undefined> = {
  None: () => undefined,
  OnlyForced: forcedTrack,
  Default: (tracks) =>
    sorted(
      tracks.filter((track) => track.rank >= 0 && !track.isExternal && (track.isDefault || track.isForced)),
      (track) => track.rank,
      (track) => (track.isDefault ? 0 : 1)
    )[0],
  Always: (tracks) => fullTrack(tracks) ?? forcedTrack(tracks),
  Smart: (tracks, foreignAudio) => (foreignAudio ? fullTrack(tracks) : undefined) ?? forcedTrack(tracks),
};

export function defaultSubtitleIndex(streams: any[], audioIndex: number, preferences: TrackPreferences): number | null {
  const languages = preferences.subtitleLanguages;
  const spoken = languageOf(streams.find((stream) => stream.Index === audioIndex)?.Language);
  const tracks = sorted(
    streams.filter((stream) => stream.Type === 'Subtitle' && !stream[GUESSED]).map((stream) => subtitleOf(stream, languages, spoken)),
    (track) => track.rank,
    (track) => (track.isExternal ? 1 : 0),
    (track) => preferences.subtitleTypes.indexOf(track.type),
    (track) => (track.isDefault ? 0 : 1),
    (track) => (track.language === spoken ? 0 : 1)
  );
  const foreignAudio = languages.length > 0 && !languages.includes(spoken ?? '');
  return SUBTITLE_MODES[preferences.subtitleMode](tracks, foreignAudio)?.index ?? null;
}
