// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useQuery } from '@tanstack/react-query';

export type ResolveOnOpenMode = 'user' | 'always' | 'never';
export type UpcomingMode = 'user' | 'caught-up' | 'airing';

export interface JellyfinServer {
  loaded: boolean;
  enabled: boolean;
  liveTv: boolean;
  pictureUploads: boolean;
  baseUrl: string;
  resolveOnOpen: ResolveOnOpenMode;
  upcomingMode: UpcomingMode;
  /** Whether users here may send plays from their own Plex, Jellyfin or Emby server. */
  mediaServerWebhooks: boolean;
  /** Whether users here may send their plays, marks and new episodes to Discord, Alexa or their own apps. */
  notificationLinks: boolean;
  /** Whether new episodes can be among them: they come from the episode alerts. */
  notificationEpisodes: boolean;
  notificationLinksMax: number;
}

async function fetchInstanceConfig(): Promise<Record<string, unknown>> {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error(`Instance config ${response.status}`);
  return response.json();
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Whether this instance runs the Jellyfin server, the address clients reach it at, and the modes it forces. */
export function useJellyfinServer(active = true): JellyfinServer {
  const { data, isSuccess } = useQuery({
    queryKey: ['instance-config'],
    queryFn: fetchInstanceConfig,
    staleTime: Infinity,
    refetchOnWindowFocus: (query) => query.state.status === 'error',
    enabled: active,
  });
  const baseUrl = typeof data?.jellyfinBaseUrl === 'string' && data.jellyfinBaseUrl.trim() ? data.jellyfinBaseUrl.trim() : window.location.origin;
  return {
    loaded: isSuccess,
    enabled: Boolean(data?.jellyfinEnabled),
    liveTv: Boolean(data?.jellyfinLiveTv),
    pictureUploads: data?.jellyfinPictureUploads === true,
    baseUrl,
    resolveOnOpen: pick(data?.jellyfinResolveOnOpen, ['user', 'always', 'never'] as const, 'user'),
    upcomingMode: pick(data?.jellyfinUpcomingMode, ['user', 'caught-up', 'airing'] as const, 'user'),
    mediaServerWebhooks: data?.mediaServerWebhooks === true,
    notificationLinks: data?.notificationLinks === true,
    notificationEpisodes: data?.notificationEpisodes === true,
    notificationLinksMax: Number(data?.notificationLinksMax) > 0 ? Number(data?.notificationLinksMax) : 5,
  };
}

export function jellyfinServerAddress(baseUrl: string, userUUID: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/jellyfin/${userUUID}`;
}
