// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { spoken } from '../copy';
import type { NotificationFormat } from './index';
import type { NotificationEvent, NotificationLink, NotificationMessage } from '../types';

const API = 'https://api-v3.voicemonkey.io';
const DEVICE = /^[A-Za-z0-9][\w.-]{0,99}$/;
const TOKEN = /^[\w.-]{8,200}$/;

const STARTS: NotificationEvent[] = ['started', 'resumed'];
const STOPS: NotificationEvent[] = ['paused', 'stopped', 'finished'];

export const validDevice = (value: unknown): value is string => typeof value === 'string' && DEVICE.test(value.trim());

/** The routine trigger device an event fires, or null when the link has none for it. */
function deviceFor(link: NotificationLink, event: NotificationEvent): string | null {
  const settings = link.voiceMonkey;
  if (!settings) return null;
  if (settings.mode === 'announce') return validDevice(settings.speaker) ? settings.speaker.trim() : null;
  if (STARTS.includes(event)) return validDevice(settings.startDevice) ? settings.startDevice.trim() : null;
  if (STOPS.includes(event)) return validDevice(settings.stopDevice) ? settings.stopDevice.trim() : null;
  return null;
}

const ERRORS: Record<string, string> = {
  INVALID_TOKEN: 'Voice Monkey does not know this token',
  UNAUTHORIZED: 'Voice Monkey needs a token',
  USER_NOT_FOUND: 'Voice Monkey does not know this token',
  DEVICE_NOT_FOUND: 'Voice Monkey has no device with this ID',
  MISSING_DEVICE: 'Pick a Voice Monkey device',
  MONTHLY_QUOTA_EXCEEDED: "This month's Voice Monkey allowance is used up",
  THROTTLED: 'Voice Monkey asked to slow down',
  ALEXA_TRIGGER_FAILED: 'Alexa did not take the trigger',
};

export const voiceMonkeyFormat: NotificationFormat = {
  kind: 'voicemonkey',
  problem(link: NotificationLink) {
    const settings = link.voiceMonkey;
    if (!settings || typeof settings.token !== 'string' || !TOKEN.test(settings.token.trim())) return 'Paste your Voice Monkey token';
    if (settings.mode === 'announce') return validDevice(settings.speaker) ? null : 'Pick the speaker to talk on';
    return validDevice(settings.startDevice) || validDevice(settings.stopDevice) ? null : 'Add at least one routine trigger device';
  },
  events(link: NotificationLink) {
    if (link.voiceMonkey?.mode === 'announce') return link.events;
    return [
      ...(validDevice(link.voiceMonkey?.startDevice) ? STARTS : []),
      ...(validDevice(link.voiceMonkey?.stopDevice) ? STOPS : []),
    ];
  },
  request(link: NotificationLink, message: NotificationMessage) {
    const device = deviceFor(link, message.event);
    const token = link.voiceMonkey?.token?.trim();
    if (!device || !token) return null;
    const announce = link.voiceMonkey?.mode === 'announce';
    return {
      url: `${API}/${announce ? 'announce' : 'trigger'}`,
      label: 'Voice Monkey',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(announce ? { device, speech: spoken(message) } : { device }),
      },
    };
  },
  reply(_status: number, text: string) {
    try {
      const body = JSON.parse(text);
      const code = typeof body?.error === 'string' ? body.error.split(':')[0] : '';
      return ERRORS[code] ?? (code ? `Voice Monkey: ${code}` : null);
    } catch {
      const code = text.trim().split(':')[0];
      return ERRORS[code] ?? null;
    }
  },
};

/** Which device an event fires, for the dashboard's test. */
export const voiceMonkeyDeviceFor = deviceFor;
