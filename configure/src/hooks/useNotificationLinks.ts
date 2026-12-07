// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useCallback, useEffect, useState } from 'react';
import { useConfig } from '@/contexts/ConfigContext';
import type { NotificationEvent, NotificationLink } from '@/contexts/config';

export interface LinkStatus {
  at: number;
  ok: boolean;
  event: NotificationEvent;
  code: number | null;
  detail: string | null;
  tries: number;
  lastOkAt: number | null;
  /** When messages were last left out for coming too fast. */
  droppedAt?: number | null;
}

export interface TestResult {
  ok: boolean;
  detail: string | null;
  code: number | null;
  event?: NotificationEvent;
  at: number;
}

const REFRESH_MS = 30_000;

/** Each saved link's last result, read when the page opens, every half minute, and after a save. */
export function useNotificationStatus(ids: string[], refresh: unknown): Record<string, LinkStatus> {
  const { auth } = useConfig();
  const [status, setStatus] = useState<Record<string, LinkStatus>>({});
  const key = ids.join(',');

  useEffect(() => {
    if (!auth.userUUID || !key) return;
    let cancelled = false;
    const read = () => fetch(`/api/notifications/${encodeURIComponent(auth.userUUID!)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: auth.password || undefined, ids: key.split(',') }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!cancelled && data?.links) setStatus(data.links); })
      .catch(() => undefined);
    void read();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void read(); }, REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [auth.userUUID, auth.password, key, refresh]);

  return status;
}

/** Sends one sample message on a link as it stands in the editor. */
export function useLinkTest(): (link: NotificationLink, event?: NotificationEvent) => Promise<TestResult> {
  const { auth } = useConfig();
  return useCallback(async (link: NotificationLink, event?: NotificationEvent) => {
    const at = Date.now();
    if (!auth.userUUID) return { ok: false, detail: 'Save this configuration once before testing', code: null, at };
    try {
      const res = await fetch(`/api/notifications/${encodeURIComponent(auth.userUUID)}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: auth.password || undefined, link, event }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) return { ok: false, detail: data?.error ?? `The test failed (${res.status})`, code: null, at };
      return { ok: data?.ok === true, detail: data?.detail ?? null, code: data?.code ?? null, event: data?.event, at };
    } catch {
      return { ok: false, detail: 'Could not reach this server', code: null, at };
    }
  }, [auth.userUUID, auth.password]);
}
