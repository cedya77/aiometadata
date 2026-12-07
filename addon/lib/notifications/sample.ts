// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { NOTIFICATION_FORMATS } from './formats';
import { messageFor } from './message';
import { NOTIFICATION_EVENTS, type NotificationEvent, type NotificationLink, type NotificationMessage } from './types';

// A well-known episode, so a test looks like the real thing with art and ids.
const SAMPLE_VIDEO = 'tt0106004:2:5';
const SAMPLE_RUNTIME_MS = 22 * 60 * 1000;

/** The message a dashboard test sends: the event asked for, else the link's first, as the person the link is for. */
export async function sampleMessage(userUUID: string, config: any, link: NotificationLink, wanted: string | null): Promise<NotificationMessage | null> {
  const events = NOTIFICATION_FORMATS[link.kind].events(link);
  const event = (wanted && NOTIFICATION_EVENTS.includes(wanted as NotificationEvent) && events.includes(wanted as NotificationEvent))
    ? wanted as NotificationEvent
    : events[0];
  if (!event) return null;

  const { listProfiles } = require('../jellyfin/profiles');
  const profiles: Array<{ id: string | null; name: string }> = listProfiles(config, userUUID);
  const person = profiles.find((profile) => link.people.length === 0 || link.people.includes(profile.id ?? 'main')) ?? profiles[0];
  const midway = event === 'stopped' || event === 'paused' || event === 'resumed';
  const message = await messageFor({
    userUUID,
    event,
    person: { key: person?.id ?? 'main', name: person?.name || 'Someone' },
    played: [{ videoId: SAMPLE_VIDEO, type: 'series', runtimeMs: SAMPLE_RUNTIME_MS }],
    positionMs: event === 'finished' ? SAMPLE_RUNTIME_MS : midway ? Math.round(SAMPLE_RUNTIME_MS * 0.45) : event === 'started' ? 0 : null,
    app: event === 'episode' || event === 'marked' || event === 'unmarked' ? null : { name: 'AIOMetadata', device: 'Test' },
  });
  return message ? { ...message, id: `test-${message.id}`, test: true } : null;
}
