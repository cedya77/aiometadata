// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Loader2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { SettingRow } from '@/components/settings/SettingRow';
import { useConfig } from '@/contexts/ConfigContext';
import { cn } from '@/lib/utils';

const CHECK_DELAY_MS = 700;
const CHECK_STALE_MS = 5 * 60_000;

const isLink = (value: string): boolean => /^https?:\/\/[^\s/]+\/\S*$/i.test(value);

async function checkLink(userUUID: string, password: string, url: string, signal: AbortSignal): Promise<{ songs?: number; error?: string }> {
  const response = await fetch(`/api/jellyfin/${encodeURIComponent(userUUID)}/theme-index`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, password: password || undefined }),
    signal,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || 'The link could not be checked');
  return body;
}

/** The address of a file of theme songs, checked by the server that will read it. */
export function ThemeIndexRow() {
  const { config, setConfig, auth } = useConfig();
  const value = config.jellyfinThemeSongsIndex ?? '';
  const url = value.trim();
  const userUUID = auth.userUUID ?? '';
  const [settled, setSettled] = useState(url);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(url), CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [url]);

  const ready = settled === url && isLink(url) && Boolean(userUUID);
  const check = useQuery({
    queryKey: ['theme-index', userUUID, settled],
    queryFn: ({ signal }) => checkLink(userUUID, auth.password ?? '', settled, signal),
    enabled: ready,
    staleTime: CHECK_STALE_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });

  let status: { tone: 'ok' | 'warn' | 'busy'; text: string } | null = null;
  if (url && !isLink(url)) status = { tone: 'warn', text: 'Needs to be an http or https link.' };
  else if (ready && check.isFetching) status = { tone: 'busy', text: 'Reading the file…' };
  else if (ready && check.data?.songs) status = { tone: 'ok', text: `${check.data.songs.toLocaleString()} songs` };
  else if (ready && (check.data?.error || check.error)) status = { tone: 'warn', text: `${check.data?.error ?? (check.error as Error).message}.` };

  return (
    <SettingRow
      id="theme-songs-file"
      htmlFor="theme-songs-link"
      className="px-4 py-4"
      label="Theme songs from a link"
      description="A JSON file of theme songs, for shows and for anime without one above. Raw GitHub links work."
      controlClassName="w-full sm:w-[26rem]"
      control={(
        <div className="space-y-1.5">
          <Input
            id="theme-songs-link"
            value={value}
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            placeholder="https://raw.githubusercontent.com/…/all.json"
            aria-describedby="theme-songs-status"
            className="font-mono text-xs"
            onChange={(event) => {
              const next = event.target.value;
              setConfig((prev) => ({ ...prev, jellyfinThemeSongsIndex: next.trim() ? next.trim() : undefined }));
            }}
          />
          <p id="theme-songs-status" aria-live="polite" className={cn('flex items-start gap-1.5 text-xs', status?.tone === 'ok' ? 'text-emerald-400' : status?.tone === 'warn' ? 'text-amber-400' : 'text-muted-foreground')}>
            {status?.tone === 'ok' ? <Check className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : null}
            {status?.tone === 'busy' ? <Loader2 className="mt-px h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" /> : null}
            {status?.text ?? 'A show whose name could mean another one stays silent.'}
          </p>
        </div>
      )}
    />
  );
}
