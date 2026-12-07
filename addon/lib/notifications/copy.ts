// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { NotificationEpisode, NotificationEvent, NotificationMessage } from './types';

const PLACEHOLDER_NAME = /^(Episode \d+|TBA|TBD)$/i;

export const EVENT_LABELS: Record<NotificationEvent, string> = {
  started: 'Started',
  paused: 'Paused',
  resumed: 'Resumed',
  finished: 'Finished',
  stopped: 'Stopped partway',
  marked: 'Marked watched',
  unmarked: 'Marked unwatched',
  episode: 'New episode',
};

/** S2E5, E12 for a show numbered without seasons, or nothing. */
export function episodeCode(episode: Pick<NotificationEpisode, 'season' | 'number'>): string {
  if (episode.number === null) return '';
  return episode.season === null ? `E${episode.number}` : `S${episode.season}E${episode.number}`;
}

export function episodeName(episode: NotificationEpisode): string | null {
  const name = episode.name?.trim();
  return name && !PLACEHOLDER_NAME.test(name) ? name : null;
}

/** "S2E5 · Duke's, We Hardly Knew Ye", or the code alone. */
export function episodeLine(episode: NotificationEpisode): string {
  return [episodeCode(episode), episodeName(episode)].filter(Boolean).join(' · ');
}

/** What several episodes amount to: "Season 2, 12 episodes", or their codes. */
export function episodesSummary(episodes: NotificationEpisode[]): string {
  if (episodes.length === 1) return episodeLine(episodes[0]);
  const seasons = new Set(episodes.map((episode) => episode.season));
  if (seasons.size === 1) {
    const [season] = seasons;
    return season === null || season === undefined ? `${episodes.length} episodes` : `Season ${season}, ${episodes.length} episodes`;
  }
  return `${episodes.length} episodes`;
}

const VERBS: Record<NotificationEvent, string> = {
  started: 'started',
  paused: 'paused',
  resumed: 'resumed',
  finished: 'finished',
  stopped: 'stopped',
  marked: 'marked as watched',
  unmarked: 'marked as unwatched',
  episode: 'has a new episode',
};

/** One line saying what happened: "Alex finished Frasier". */
export function headline(message: NotificationMessage): string {
  if (message.event === 'episode') {
    return message.episodes.length > 1 ? `${message.episodes.length} new episodes of ${message.title.name}` : `New episode of ${message.title.name}`;
  }
  if (message.event === 'marked' || message.event === 'unmarked') {
    return `${message.person.name} ${VERBS[message.event].replace('marked', `marked ${message.title.name}`)}`;
  }
  return `${message.person.name} ${VERBS[message.event]} ${message.title.name}`;
}

function spokenEpisode(episode: NotificationEpisode): string {
  if (episode.number === null) return '';
  return episode.season === null ? `episode ${episode.number}` : `season ${episode.season} episode ${episode.number}`;
}

/** What an Echo says: plain words, no codes or symbols. */
export function spoken(message: NotificationMessage): string {
  const title = message.title.name;
  const single = message.episodes.length === 1 ? spokenEpisode(message.episodes[0]) : '';
  const several = message.episodes.length > 1 ? `${message.episodes.length} episodes` : '';
  const what = [title, single || several].filter(Boolean).join(', ');
  const who = message.person.name;
  const lead = message.test ? 'This is a test from AIOMetadata. ' : '';
  switch (message.event) {
    case 'episode':
      return `${lead}${message.episodes.length > 1 ? `${message.episodes.length} new episodes of ${title} are out.` : `A new episode of ${title} is out${single ? `: ${single}` : ''}.`}`;
    case 'marked':
      return `${lead}${who} marked ${what} as watched.`;
    case 'unmarked':
      return `${lead}${who} marked ${what} as unwatched.`;
    case 'stopped':
      return `${lead}${who} stopped watching ${what}.`;
    case 'started':
      return `${lead}${who} started watching ${what}.`;
    default:
      return `${lead}${who} ${VERBS[message.event]} ${what}.`;
  }
}

/** "45% in, 12 min left" for a play that stopped partway; null when nothing useful is known. */
export function progressLine(message: NotificationMessage): string | null {
  const position = message.position;
  if (!position || position.percent === null) return null;
  const left = position.runtimeMs ? Math.max(0, Math.round((position.runtimeMs - position.ms) / 60000)) : null;
  return [`${position.percent}% in`, left !== null && left > 0 ? `${left} min left` : null].filter(Boolean).join(', ');
}
