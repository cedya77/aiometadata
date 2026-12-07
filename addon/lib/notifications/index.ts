// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { deliver } from './deliver';
import { linksFor, personKeyOf } from './links';
import { messageFor, type Played } from './message';
import type { NotificationEvent } from './types';

const logger = consola.withTag('Notifications');

export interface PlayApp {
  client: string;
  device?: string | null;
}

/**
 * The account's own configuration, which holds the links. The one a play was handled with may be a
 * person's, scoped or taken from the account they keep their trackers on.
 */
async function ownConfig(userUUID: string): Promise<any | null> {
  try {
    return await require('../configApi').loadSharedConfig(userUUID);
  } catch {
    return null;
  }
}

function personOf(config: any, userUUID: string, profileId: string | null): { key: string; name: string } {
  const { listProfiles } = require('../jellyfin/profiles');
  const profiles: Array<{ id: string | null; name: string }> = listProfiles(config, userUUID);
  const found = profiles.find((profile) => (profile.id ?? null) === (profileId || null)) ?? profiles[0];
  return { key: personKeyOf(found?.id), name: found?.name || 'Someone' };
}

async function send(userUUID: string, viewer: any, event: NotificationEvent, played: Played[], extra: { positionMs?: number | null; app?: PlayApp | null }): Promise<void> {
  const config = await ownConfig(userUUID);
  if (!config) return;
  const profileId: string | null = typeof viewer?.jellyfinProfileId === 'string' && viewer.jellyfinProfileId ? viewer.jellyfinProfileId : null;
  const person = personOf(config, userUUID, profileId);
  const links = linksFor(config, event, person.key);
  if (!links.length) return;
  const message = await messageFor({
    userUUID,
    event,
    person,
    played,
    positionMs: extra.positionMs,
    app: extra.app ? { name: extra.app.client, device: extra.app.device || null } : null,
  });
  if (!message) return;
  for (const link of links) deliver(userUUID, link, message);
}

/**
 * Pauses waiting to be sent, one per play. A player seeking reports a pause and a resume a second
 * apart, again and again while it scrubs; held a moment, such a pair cancels out and sends nothing.
 */
const heldPauses = new Map<string, NodeJS.Timeout>();

const pauseSettleMs = (): number => envInt('NOTIFICATION_PAUSE_SETTLE_SECONDS', 5, 0) * 1000;

/** A play started, paused, resumed or ended, as this server settled it. */
export function notifyPlay(
  userUUID: string,
  viewer: any,
  session: { videoId: string; stremioType: 'movie' | 'series'; runtimeMs: number | null },
  step: 'start' | 'pause' | 'stop',
  detail: { positionMs: number; played: boolean | null; resumed?: boolean; app?: PlayApp | null },
): void {
  const event: NotificationEvent = step === 'start'
    ? (detail.resumed ? 'resumed' : 'started')
    : step === 'pause' ? 'paused' : detail.played === true ? 'finished' : 'stopped';
  const go = () => send(userUUID, viewer, event, [{ videoId: session.videoId, type: session.stremioType, runtimeMs: session.runtimeMs }], { positionMs: detail.positionMs, app: detail.app })
    .catch((error: any) => logger.debug(`Notifying ${event} for ${userUUID} failed: ${error?.message || error}`));

  const play = `${userUUID}|${viewer?.jellyfinProfileId || ''}|${session.videoId}`;
  const held = heldPauses.get(play);
  if (held) {
    clearTimeout(held);
    heldPauses.delete(play);
    // The pause never went out, so going on from it is no news either.
    if (event === 'resumed') return;
  }
  const settleMs = pauseSettleMs();
  if (event === 'paused' && settleMs > 0) {
    const timer = setTimeout(() => {
      heldPauses.delete(play);
      go();
    }, settleMs);
    timer.unref?.();
    heldPauses.set(play, timer);
    return;
  }
  go();
}

/** One title, or several episodes of one show, marked watched or unwatched together. */
export function notifyMark(
  userUUID: string,
  viewer: any,
  sessions: Array<{ videoId: string; stremioType: 'movie' | 'series'; runtimeMs: number | null; descriptor: any }>,
  played: boolean,
  app?: PlayApp | null,
): void {
  if (!sessions.length) return;
  const event: NotificationEvent = played ? 'marked' : 'unmarked';
  // Marks across several titles at once are rare; each title gets its own message.
  const byTitle = new Map<string, Played[]>();
  for (const session of sessions) {
    const parent = session.stremioType === 'series' ? String(session.descriptor?.i ?? session.videoId) : session.videoId;
    byTitle.set(parent, [...(byTitle.get(parent) ?? []), { videoId: session.videoId, type: session.stremioType, runtimeMs: session.runtimeMs }]);
  }
  for (const group of [...byTitle.values()].slice(0, 5)) {
    send(userUUID, viewer, event, group, { app })
      .catch((error: any) => logger.debug(`Notifying ${event} for ${userUUID} failed: ${error?.message || error}`));
  }
}
