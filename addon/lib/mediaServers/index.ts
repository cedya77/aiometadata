// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { emby } from './emby';
import { jellyfin } from './jellyfin';
import { plex } from './plex';
import type { MediaServer, ServerEvent } from './types';

export const MEDIA_SERVERS: MediaServer[] = [plex, jellyfin, emby];

/** The server a payload came from, and what it reports; one link takes every server's. */
export function readServerEvent(payload: unknown): { server: MediaServer; event: ServerEvent | null } | null {
  if (!payload || typeof payload !== 'object') return null;
  const server = MEDIA_SERVERS.find((candidate) => candidate.sends(payload));
  return server ? { server, event: server.parse(payload) } : null;
}

export function mediaServerWebhooksOffered(): boolean {
  const { getSetting } = require('../settingsService');
  return String(getSetting('MEDIA_SERVER_WEBHOOKS') || 'true').trim().toLowerCase() !== 'false';
}
