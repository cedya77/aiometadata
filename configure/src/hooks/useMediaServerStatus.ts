// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useState } from 'react';
import { useConfig } from '@/contexts/ConfigContext';

export type MediaServerId = 'plex' | 'jellyfin' | 'emby';

export interface MediaServerStatus {
  lastAt: number | null;
  lastServer: MediaServerId | null;
  unmatched: Array<{ name: string; server: MediaServerId; at: number }>;
  unresolved: Array<{ title: string; server: MediaServerId; at: number }>;
}

/** What the webhook link last received, read again whenever refresh changes. */
export function useMediaServerStatus(enabled: boolean, refresh: unknown): MediaServerStatus | null {
  const { auth } = useConfig();
  const [status, setStatus] = useState<MediaServerStatus | null>(null);

  useEffect(() => {
    if (!enabled || !auth.userUUID) return;
    let cancelled = false;
    fetch(`/api/media-server/${encodeURIComponent(auth.userUUID)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: auth.password || undefined }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setStatus({
          lastAt: Number(data.lastAt) || null,
          lastServer: data.lastServer ?? null,
          unmatched: Array.isArray(data.unmatched) ? data.unmatched : [],
          unresolved: Array.isArray(data.unresolved) ? data.unresolved : [],
        });
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [enabled, auth.userUUID, auth.password, refresh]);

  return status;
}
