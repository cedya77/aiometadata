// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { NotificationEvent, NotificationKind, NotificationLink } from '@/contexts/config';

export const EVENT_GROUPS: Array<{ title: string; events: NotificationEvent[] }> = [
  { title: 'While watching', events: ['started', 'paused', 'resumed', 'finished', 'stopped'] },
  { title: 'Marked by hand', events: ['marked', 'unmarked'] },
  { title: 'From the calendar', events: ['episode'] },
];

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

export const EVENT_HINTS: Record<NotificationEvent, string> = {
  started: 'A play begins',
  paused: 'A play is paused',
  resumed: 'A paused play goes on',
  finished: 'Played to the Watched after point',
  stopped: 'Closed before the end',
  marked: 'Set as watched in an app or here',
  unmarked: 'Set back to unwatched',
  episode: 'An episode of a show you follow airs',
};

export const KIND_LABELS: Record<NotificationKind, string> = {
  discord: 'Discord',
  homeassistant: 'Home Assistant',
  json: 'Any app',
  voicemonkey: 'Alexa',
};

const DISCORD = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d{5,25}\/[\w-]{20,120}(?:\?thread_id=\d{5,25})?$/;
const DEVICE = /^[A-Za-z0-9][\w.-]{0,99}$/;
const TOKEN = /^[\w.-]{8,200}$/;
const SECRET = /^whsec_[A-Za-z0-9_-]{32,128}$/;

const STARTS: NotificationEvent[] = ['started', 'resumed'];
const STOPS: NotificationEvent[] = ['paused', 'stopped', 'finished'];

export const isDiscordWebhook = (url: string | undefined): boolean => Boolean(url && DISCORD.test(url.trim().replace(/\/+$/, '')));
export const validDevice = (value: string | undefined): boolean => Boolean(value && DEVICE.test(value.trim()));

const HA_WEBHOOK_PATH = /\/api\/webhook\/([^/?#]+)\/?$/;

/** A Home Assistant webhook trigger's address: /api/webhook/<id> on an instance, or a Nabu Casa cloud hook. */
export function isHomeAssistantWebhook(url: string | undefined): boolean {
  if (!isJsonEndpoint(url)) return false;
  const parsed = new URL(url!.trim());
  return HA_WEBHOOK_PATH.test(parsed.pathname) || (parsed.hostname === 'hooks.nabu.casa' && parsed.pathname.length > 1);
}

/** An address split into the instance and the webhook ID, or a cloud hook kept whole. */
export function homeAssistantParts(url: string | undefined): { base: string; id: string | null; cloud: boolean } {
  const value = (url ?? '').trim();
  try {
    const parsed = new URL(value);
    if (parsed.hostname === 'hooks.nabu.casa') return { base: value, id: null, cloud: true };
    const found = HA_WEBHOOK_PATH.exec(parsed.pathname);
    if (found) return { base: `${parsed.origin}${parsed.pathname.slice(0, found.index)}`, id: decodeURIComponent(found[1]), cloud: false };
  } catch {
    // not an address yet
  }
  return { base: value, id: null, cloud: false };
}

export function homeAssistantUrl(base: string, id: string): string {
  const trimmed = base.trim().replace(/\/+$/, '');
  return trimmed ? `${trimmed}/api/webhook/${encodeURIComponent(id)}` : '';
}

export const newWebhookId = (): string => `aiom-${randomToken(12).toLowerCase().replace(/[^a-z0-9]/g, '')}`;

export function lightsAutomation(id: string): string {
  return `alias: Dim the lights while watching
triggers:
  - trigger: webhook
    webhook_id: ${id}
    allowed_methods: [POST]
    local_only: false
actions:
  - choose:
      - conditions: "{{ trigger.json.event in ['started', 'resumed'] }}"
        sequence:
          - action: light.turn_on
            target: { entity_id: light.living_room }
            data: { brightness_pct: 10 }
      - conditions: "{{ trigger.json.event in ['paused', 'stopped', 'finished'] }}"
        sequence:
          - action: light.turn_on
            target: { entity_id: light.living_room }
            data: { brightness_pct: 80 }`;
}

export function phoneAutomation(id: string): string {
  return `alias: Tell my phone
triggers:
  - trigger: webhook
    webhook_id: ${id}
    allowed_methods: [POST]
    local_only: false
actions:
  - action: notify.mobile_app_your_phone
    data:
      title: "{{ trigger.json.title.name }}"
      message: "{{ trigger.json.summary }}"`;
}

export function isJsonEndpoint(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

/** What a link still needs before it can send, or null; the server holds the same rules. */
export function problemOf(link: NotificationLink): string | null {
  if (link.kind === 'discord') return isDiscordWebhook(link.url) ? null : 'Paste a Discord webhook link';
  if (link.kind === 'homeassistant') return isHomeAssistantWebhook(link.url) ? null : 'Add your Home Assistant address';
  if (link.kind === 'json') {
    if (!isJsonEndpoint(link.url)) return 'Paste the address to send to';
    return link.secret && SECRET.test(link.secret) ? null : 'Make a signing secret';
  }
  const vm = link.voiceMonkey;
  if (!vm || !TOKEN.test(vm.token.trim())) return 'Paste your Voice Monkey token';
  if (vm.mode === 'announce') return validDevice(vm.speaker) ? null : 'Pick the speaker to talk on';
  return validDevice(vm.startDevice) || validDevice(vm.stopDevice) ? null : 'Add at least one routine trigger device';
}

const ORDER: NotificationEvent[] = EVENT_GROUPS.flatMap((group) => group.events);

/** The events a link sends, in the editor's order: an Alexa routine link sends the ones its devices cover. */
export function eventsOf(link: NotificationLink): NotificationEvent[] {
  const events = link.kind !== 'voicemonkey' || link.voiceMonkey?.mode === 'announce'
    ? link.events
    : [...(validDevice(link.voiceMonkey?.startDevice) ? STARTS : []), ...(validDevice(link.voiceMonkey?.stopDevice) ? STOPS : [])];
  return [...events].sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}

function randomToken(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return btoa(String.fromCharCode(...buffer)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const newLinkId = (): string => randomToken(9);
export const newSigningSecret = (): string => `whsec_${randomToken(32)}`;

const DEFAULT_EVENTS: Record<NotificationKind, NotificationEvent[]> = {
  discord: ['finished', 'episode'],
  homeassistant: ['started', 'paused', 'resumed', 'finished', 'stopped'],
  voicemonkey: ['finished', 'episode'],
  json: ['started', 'paused', 'resumed', 'finished', 'stopped'],
};

export function newLink(kind: NotificationKind): NotificationLink {
  return {
    id: newLinkId(),
    name: '',
    enabled: true,
    kind,
    ...(kind === 'json' ? { secret: newSigningSecret() } : {}),
    ...(kind === 'voicemonkey' ? { voiceMonkey: { token: '', mode: 'trigger' as const } } : {}),
    people: [],
    events: DEFAULT_EVENTS[kind],
    createdAt: Date.now(),
  };
}

/** The same link moved to another kind, keeping what still fits. */
export function withKind(link: NotificationLink, kind: NotificationKind): NotificationLink {
  if (link.kind === kind) return link;
  const fresh = newLink(kind);
  return {
    ...fresh,
    id: link.id,
    name: link.name,
    enabled: link.enabled,
    people: link.people,
    createdAt: link.createdAt,
    // An address only carries over between the two kinds that take the same body.
    url: (kind === 'json' || kind === 'homeassistant') && (link.kind === 'json' || link.kind === 'homeassistant') ? link.url : undefined,
  };
}

export function defaultName(link: NotificationLink): string {
  if (link.kind === 'discord') return 'Discord';
  if (link.kind === 'homeassistant') return 'Home Assistant';
  if (link.kind === 'voicemonkey') return link.voiceMonkey?.mode === 'announce' ? 'Alexa announcements' : 'Alexa routines';
  try {
    return new URL(link.url ?? '').host || 'My app';
  } catch {
    return 'My app';
  }
}

/** Where a link sends, shortened for a list. */
export function destinationOf(link: NotificationLink): string {
  if (link.kind === 'voicemonkey') {
    const vm = link.voiceMonkey;
    if (vm?.mode === 'announce') return vm.speaker ? `Speaks on ${vm.speaker}` : 'Voice Monkey';
    const devices = [vm?.startDevice, vm?.stopDevice].filter((device) => validDevice(device));
    return devices.length ? `Routines ${devices.join(' and ')}` : 'Voice Monkey';
  }
  try {
    const url = new URL(link.url ?? '');
    if (link.kind === 'discord') return 'Discord webhook';
    if (link.kind === 'homeassistant') return url.hostname === 'hooks.nabu.casa' ? 'Nabu Casa cloud webhook' : `${url.host}, webhook ${homeAssistantParts(link.url).id ?? ''}`.replace(/, webhook $/, '');
    return url.host;
  } catch {
    return link.kind === 'discord' ? 'Discord webhook' : 'No address yet';
  }
}

/** The body a JSON link receives, for showing on the dashboard. */
export const SAMPLE_BODY = `{
  "id": "Zq3xV0b1QWm8kP2cR7tYfA",
  "event": "finished",
  "at": "2026-12-07T21:14:03.000Z",
  "summary": "Alex finished Frasier",
  "person": { "key": "main", "name": "Alex" },
  "title": {
    "type": "series", "name": "Frasier", "year": null, "id": "tt0106004",
    "ids": { "imdb": "tt0106004", "tmdb": "3452", "tvdb": "77811" },
    "poster": "https://…", "backdrop": "https://…",
    "genres": ["Comedy"], "anime": false
  },
  "episode": { "season": 2, "number": 5, "name": "Duke's, We Hardly Knew Ye", "videoId": "tt0106004:2:5" },
  "episodes": [ … the same, one for each episode marked together … ],
  "position": { "ms": 1320000, "runtimeMs": 1320000, "percent": 100 },
  "app": { "name": "Jellyfin Android TV", "device": "Living room" },
  "test": false
}`;

export const SIGNATURE_CHECK = `// X-AIOM-Signature: t=<unix seconds>,v1=<hex>
const [t, v1] = header.split(',').map((part) => part.split('=')[1]);
const expected = crypto.createHmac('sha256', SECRET)
  .update(\`\${t}.\${rawBody}\`).digest('hex');
const valid = v1?.length === expected.length
  && crypto.timingSafeEqual(Buffer.from(v1), Buffer.from(expected))
  && Math.abs(Date.now() / 1000 - Number(t)) < 300;`;
