// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { NotificationFormat } from './index';
import { jsonBody, jsonEndpoint, signature } from './json';
import type { NotificationLink, NotificationMessage } from '../types';

/** A webhook trigger's address: /api/webhook/<id> on the user's own instance, or a Nabu Casa cloud hook. */
export function homeAssistantWebhook(raw: unknown): string | null {
  const url = jsonEndpoint(raw);
  if (!url) return null;
  const parsed = new URL(url);
  if (/\/api\/webhook\/[^/]+\/?$/.test(parsed.pathname)) return url;
  return parsed.hostname === 'hooks.nabu.casa' && parsed.pathname.length > 1 ? url : null;
}

/** The same body as any JSON link, sent to a webhook trigger, whose automation reads it as trigger.json. */
export const homeAssistantFormat: NotificationFormat = {
  kind: 'homeassistant',
  problem(link: NotificationLink) {
    return homeAssistantWebhook(link.url) ? null : 'Add your Home Assistant address';
  },
  events(link: NotificationLink) {
    return link.events;
  },
  request(link: NotificationLink, message: NotificationMessage) {
    const url = homeAssistantWebhook(link.url);
    if (!url) return null;
    const body = JSON.stringify(jsonBody(message));
    return {
      url,
      label: 'Home Assistant',
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-aiom-event': message.event,
          'x-aiom-delivery': message.id,
          ...(link.secret ? { 'x-aiom-signature': signature(link.secret, body) } : {}),
        },
        body,
      },
    };
  },
  reply() {
    return null;
  },
};
