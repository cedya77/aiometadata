// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHmac } from 'crypto';
import { headline } from '../copy';
import type { NotificationFormat } from './index';
import type { NotificationLink, NotificationMessage } from '../types';

export const SIGNING_SECRET = /^whsec_[A-Za-z0-9_-]{32,128}$/;

/** An http(s) address with no login in it, or null. */
export function jsonEndpoint(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The body every JSON link receives; documented on the dashboard, so its shape only grows. */
export function jsonBody(message: NotificationMessage): Record<string, unknown> {
  return {
    id: message.id,
    event: message.event,
    at: new Date(message.at).toISOString(),
    summary: headline(message),
    person: message.person,
    title: message.title,
    episode: message.episodes.length === 1 ? message.episodes[0] : null,
    episodes: message.episodes,
    position: message.position,
    app: message.app,
    test: message.test === true,
  };
}

/** Stripe's scheme: the receiver recomputes HMAC-SHA256 over "timestamp.body" and compares. */
export function signature(secret: string, body: string, at = Math.floor(Date.now() / 1000)): string {
  return `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${body}`).digest('hex')}`;
}

export const jsonFormat: NotificationFormat = {
  kind: 'json',
  problem(link: NotificationLink) {
    if (!jsonEndpoint(link.url)) return 'Paste the address to send to';
    return typeof link.secret === 'string' && SIGNING_SECRET.test(link.secret) ? null : 'Make a signing secret';
  },
  events(link: NotificationLink) {
    return link.events;
  },
  request(link: NotificationLink, message: NotificationMessage) {
    const url = jsonEndpoint(link.url);
    if (!url || !link.secret) return null;
    const body = JSON.stringify(jsonBody(message));
    return {
      url,
      label: new URL(url).host,
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aiom-event': message.event,
          'x-aiom-delivery': message.id,
          'x-aiom-signature': signature(link.secret, body),
        },
        body,
      },
    };
  },
  reply() {
    return null;
  },
};
