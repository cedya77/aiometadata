// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { envInt } from '../../utils/envNumber';
import { NOTIFICATION_FORMATS } from './formats';
import { NOTIFICATION_EVENTS, NOTIFICATION_KINDS, type NotificationEvent, type NotificationKind, type NotificationLink } from './types';

const LINK_ID = /^[A-Za-z0-9_-]{6,40}$/;

export function notificationLinksOffered(): boolean {
  const { getSetting } = require('../settingsService');
  return String(getSetting('NOTIFICATION_LINKS') ?? 'true').trim().toLowerCase() !== 'false';
}

export const maxLinks = (): number => envInt('NOTIFICATION_LINKS_MAX', 5, 1);

/** Whether new episodes can be sent: they come from the episode alerts' calendar. */
export function episodeLinksOffered(): boolean {
  const { alertsOn } = require('../jellyfin/episodeAlerts');
  return notificationLinksOffered() && alertsOn();
}

const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/** A link as stored, read defensively: the configuration is the user's to write. */
export function readLink(raw: any): NotificationLink | null {
  if (!raw || typeof raw !== 'object' || !LINK_ID.test(String(raw.id ?? ''))) return null;
  const kind = String(raw.kind) as NotificationKind;
  if (!NOTIFICATION_KINDS.includes(kind)) return null;
  const events = Array.isArray(raw.events) ? raw.events.filter((event: unknown): event is NotificationEvent => NOTIFICATION_EVENTS.includes(event as NotificationEvent)) : [];
  const people = Array.isArray(raw.people) ? raw.people.filter((key: unknown) => typeof key === 'string' && key.length <= 64).slice(0, 50) : [];
  const vm = raw.voiceMonkey && typeof raw.voiceMonkey === 'object' ? raw.voiceMonkey : null;
  return {
    id: String(raw.id),
    name: text(raw.name, 60) ?? 'Link',
    enabled: raw.enabled !== false,
    kind,
    url: text(raw.url, 2048),
    secret: text(raw.secret, 200),
    ...(vm ? {
      voiceMonkey: {
        token: text(vm.token, 200) ?? '',
        mode: vm.mode === 'announce' ? 'announce' as const : 'trigger' as const,
        startDevice: text(vm.startDevice, 100),
        stopDevice: text(vm.stopDevice, 100),
        speaker: text(vm.speaker, 100),
      },
    } : {}),
    people: [...new Set<string>(people)],
    events: [...new Set<NotificationEvent>(events)],
    createdAt: Number(raw.createdAt) > 0 ? Number(raw.createdAt) : 0,
  };
}

/** Every stored link, the first few the server allows, whether or not it can send. */
export function linksOf(config: any): NotificationLink[] {
  const raw = Array.isArray(config?.notificationLinks) ? config.notificationLinks : [];
  return raw.map(readLink).filter((link: NotificationLink | null): link is NotificationLink => link !== null).slice(0, maxLinks());
}

export function linkProblem(link: NotificationLink): string | null {
  return NOTIFICATION_FORMATS[link.kind].problem(link);
}

/** The links that send this event for this person. */
export function linksFor(config: any, event: NotificationEvent, person: string): NotificationLink[] {
  if (!notificationLinksOffered()) return [];
  return linksOf(config).filter((link) =>
    link.enabled
    && (link.people.length === 0 || link.people.includes(person))
    && NOTIFICATION_FORMATS[link.kind].events(link).includes(event)
    && linkProblem(link) === null);
}

/** Links as saved: each dated by when it was first saved, so it never sends what happened before it existed. */
export function stampLinks(raw: unknown[]): unknown[] {
  const now = Date.now();
  return raw.map((link: any) => {
    if (!link || typeof link !== 'object') return link;
    const at = Number(link.createdAt);
    return Number.isFinite(at) && at > 0 && at <= now + 60_000 ? link : { ...link, createdAt: now };
  });
}

export const personKeyOf = (profileId: string | null | undefined): string => profileId || 'main';
