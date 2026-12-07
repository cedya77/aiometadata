// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

export const NOTIFICATION_EVENTS = ['started', 'paused', 'resumed', 'finished', 'stopped', 'marked', 'unmarked', 'episode'] as const;
export type NotificationEvent = typeof NOTIFICATION_EVENTS[number];

export const NOTIFICATION_KINDS = ['discord', 'homeassistant', 'json', 'voicemonkey'] as const;
export type NotificationKind = typeof NOTIFICATION_KINDS[number];

export interface VoiceMonkeySettings {
  token: string;
  mode: 'trigger' | 'announce';
  /** Routine trigger device fired when a play starts or resumes, and by any other event the link takes. */
  startDevice?: string;
  /** Routine trigger device fired when a play pauses, stops or finishes. */
  stopDevice?: string;
  /** The speaker an announcement plays on. */
  speaker?: string;
}

export interface NotificationLink {
  id: string;
  name: string;
  enabled: boolean;
  kind: NotificationKind;
  /** Discord, Home Assistant and JSON links. */
  url?: string;
  /** JSON links: what each message is signed with. */
  secret?: string;
  voiceMonkey?: VoiceMonkeySettings;
  /** Person keys ('main' or a household person's id); empty means everyone. */
  people: string[];
  events: NotificationEvent[];
  createdAt: number;
}

export interface NotificationIds {
  imdb?: string;
  tmdb?: string;
  tvdb?: string;
  kitsu?: string;
  mal?: string;
  anilist?: string;
}

export interface NotificationEpisode {
  season: number | null;
  number: number | null;
  name: string | null;
  videoId: string;
}

/** One thing that happened, the same for every kind of link. */
export interface NotificationMessage {
  /** Stable per happening, so a receiver can drop a retried delivery. */
  id: string;
  event: NotificationEvent;
  at: number;
  person: { key: string; name: string };
  title: {
    type: 'movie' | 'series';
    name: string;
    year: string | null;
    id: string;
    ids: NotificationIds;
    poster: string | null;
    backdrop: string | null;
    /** As the title's meta lists them. */
    genres: string[];
    anime: boolean;
  };
  /** The episode played or marked; a mark of several lists them all. */
  episodes: NotificationEpisode[];
  position: { ms: number; runtimeMs: number | null; percent: number | null } | null;
  app: { name: string; device: string | null } | null;
  /** A test sent from the dashboard. */
  test?: boolean;
}

export interface DeliveryRequest {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
  /** Shown in place of the URL wherever a delivery is described. */
  label: string;
}
