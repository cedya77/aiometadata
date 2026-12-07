// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { EVENT_LABELS, episodeLine, episodeName, episodeCode, headline, progressLine } from '../copy';
import type { NotificationFormat } from './index';
import type { NotificationEvent, NotificationLink, NotificationMessage } from '../types';

const WEBHOOK = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d{5,25}\/[\w-]{20,120}$/;

const COLOURS: Record<NotificationEvent, number> = {
  started: 0x22c55e,
  resumed: 0x22c55e,
  paused: 0xf59e0b,
  finished: 0x3b82f6,
  stopped: 0x64748b,
  marked: 0x14b8a6,
  unmarked: 0x71717a,
  episode: 0x8b5cf6,
};

const MAX_LISTED = 10;

/** The webhook URL with only the thread it posts in kept from its query. */
export function discordWebhook(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const base = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  if (!WEBHOOK.test(base)) return null;
  const thread = url.searchParams.get('thread_id');
  return thread && /^\d{5,25}$/.test(thread) ? `${base}?thread_id=${thread}` : base;
}

function link(message: NotificationMessage): string | undefined {
  const { imdb, tmdb } = message.title.ids;
  if (imdb) return `https://www.imdb.com/title/${imdb}/`;
  if (tmdb) return `https://www.themoviedb.org/${message.title.type === 'movie' ? 'movie' : 'tv'}/${tmdb}`;
  return undefined;
}

function description(message: NotificationMessage): string | undefined {
  const lines: string[] = [];
  if (message.episodes.length === 1) {
    const episode = message.episodes[0];
    const code = episodeCode(episode);
    const name = episodeName(episode);
    if (code || name) lines.push([code ? `**${code}**` : null, name].filter(Boolean).join(' · '));
  } else if (message.episodes.length > 1) {
    for (const episode of message.episodes.slice(0, MAX_LISTED)) lines.push(episodeLine(episode) || 'Episode');
    if (message.episodes.length > MAX_LISTED) lines.push(`and ${message.episodes.length - MAX_LISTED} more`);
  }
  if (message.event === 'stopped') {
    const progress = progressLine(message);
    if (progress) lines.push(progress);
  }
  return lines.length ? lines.join('\n') : undefined;
}

function footer(message: NotificationMessage): string {
  const parts = message.event === 'episode' ? ['Episode alert'] : [EVENT_LABELS[message.event]];
  if (message.app) parts.push([message.app.name, message.app.device].filter(Boolean).join(' on '));
  if (message.test) parts.push('Test message');
  return parts.join(' · ');
}

function payload(message: NotificationMessage, avatar: string | null): any {
  const year = message.title.type === 'movie' && message.title.year ? ` (${message.title.year})` : '';
  const author = message.event === 'episode'
    ? (message.episodes.length > 1 ? `${message.episodes.length} new episodes` : 'New episode')
    : headline(message).replace(` ${message.title.name}`, '');
  return {
    username: 'AIOMetadata',
    ...(avatar ? { avatar_url: avatar } : {}),
    // Titles and names come from outside; none of them may ping anyone.
    allowed_mentions: { parse: [] },
    embeds: [{
      author: { name: author.slice(0, 256) },
      title: `${message.title.name}${year}`.slice(0, 256),
      ...(link(message) ? { url: link(message) } : {}),
      ...(description(message) ? { description: description(message)!.slice(0, 4000) } : {}),
      color: COLOURS[message.event],
      ...(message.title.poster ? { thumbnail: { url: message.title.poster } } : {}),
      footer: { text: footer(message).slice(0, 2048) },
      timestamp: new Date(message.at).toISOString(),
    }],
  };
}

function instanceAvatar(): string | null {
  const host = String(process.env.HOST_NAME || '').trim().replace(/\/+$/, '');
  if (!host) return null;
  return `${host.includes('://') ? host : `https://${host}`}/favicon.png`;
}

export const discordFormat: NotificationFormat = {
  kind: 'discord',
  problem(link: NotificationLink) {
    return discordWebhook(link.url) ? null : 'Paste a Discord webhook link';
  },
  events(link: NotificationLink) {
    return link.events;
  },
  request(link: NotificationLink, message: NotificationMessage) {
    const url = discordWebhook(link.url);
    if (!url) return null;
    return {
      url,
      label: 'Discord',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload(message, instanceAvatar())),
      },
    };
  },
  reply(status: number, text: string) {
    try {
      const body = JSON.parse(text);
      if (status === 404 || body?.code === 10015) return 'Discord says this webhook no longer exists';
      if (typeof body?.message === 'string') return `Discord: ${body.message}`;
    } catch {
      // not JSON
    }
    return null;
  },
};
