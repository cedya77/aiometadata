// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { discordFormat } from './discord';
import { homeAssistantFormat } from './homeAssistant';
import { jsonFormat } from './json';
import { voiceMonkeyFormat } from './voiceMonkey';
import type { DeliveryRequest, NotificationEvent, NotificationKind, NotificationLink, NotificationMessage } from '../types';

export interface NotificationFormat {
  kind: NotificationKind;
  /** What the link still needs before it can send, or null. */
  problem(link: NotificationLink): string | null;
  /** The events the link sends, after what the format itself allows. */
  events(link: NotificationLink): NotificationEvent[];
  /** The request for one message, or null when this event goes nowhere on this link. */
  request(link: NotificationLink, message: NotificationMessage): DeliveryRequest | null;
  /** A refusal put in plain words, or null to show the status code. */
  reply(status: number, text: string): string | null;
}

export const NOTIFICATION_FORMATS: Record<NotificationKind, NotificationFormat> = {
  discord: discordFormat,
  homeassistant: homeAssistantFormat,
  voicemonkey: voiceMonkeyFormat,
  json: jsonFormat,
};
