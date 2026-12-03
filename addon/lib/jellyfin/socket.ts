// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { LRUCache } from 'lru-cache';
import { createHash, randomUUID } from 'crypto';
import { envInt } from '../../utils/envNumber';
import redis from '../redisClient';
import { readTokenSession } from './tokens';
import { profileKey, profileUserId } from './profiles';
import { dashedGuid } from './idsCodec';

const logger = consola.withTag('Jellyfin');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PATH = /^\/jellyfin\/([^/?]+)(?:\/emby)?\/socket(?:\?|$)/i;

function accept(key: string): string {
  return createHash('sha1').update(key + GUID).digest('base64');
}

function reject(socket: any, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
}

/** Text frames only. A server frame is never masked. */
function textFrame(payload: string): Buffer {
  const body = Buffer.from(payload, 'utf8');
  if (body.length > 0xffff) {
    const header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(body.length), 2);
    return Buffer.concat([header, body]);
  }
  if (body.length > 125) {
    const header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(body.length, 2);
    return Buffer.concat([header, body]);
  }
  return Buffer.concat([Buffer.from([0x81, body.length]), body]);
}

/** Opcode and unmasked payload of one client frame, or null if it is partial. */
function readFrame(buffer: Buffer): { opcode: number; payload: Buffer; size: number } | null {
  if (buffer.length < 2) return null;

  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;

  if (length === 126) {
    if (buffer.length < offset + 2) return null;
    length = buffer.readUInt16BE(offset);
    offset += 2;
  } else if (length === 127) {
    if (buffer.length < offset + 8) return null;
    length = Number(buffer.readBigUInt64BE(offset));
    offset += 8;
  }

  const mask = masked ? buffer.subarray(offset, offset + 4) : null;
  if (masked) offset += 4;
  if (buffer.length < offset + length) return null;

  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (mask) {
    for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i % 4];
  }

  return { opcode, payload, size: offset + length };
}

interface Listener {
  userId: string;
  userUUID: string;
  profile: string;
  profileId: string | null;
  deviceId: string | null;
  token?: string;
  tokenKey?: string;
  /** The headers the client connected with, which name it as a request's would. */
  headers: Record<string, string>;
  send: (MessageType: string, Data?: any) => void;
  feed?: SessionFeed;
}

/** A client following the session list, as Jellyfin's `SessionsStart` asks. */
interface SessionFeed {
  gapMs: number;
  sentAt: number;
  last: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  refresh: ReturnType<typeof setInterval>;
  busy: boolean;
  again: boolean;
}

type DeviceHook = (userUUID: string, profile: string, deviceId: string) => unknown;
const goneHooks: DeviceHook[] = [];
const backHooks: DeviceHook[] = [];

export const onDeviceGone = (fn: DeviceHook): void => void goneHooks.push(fn);
export const onDeviceBack = (fn: DeviceHook): void => void backHooks.push(fn);

function fire(hooks: DeviceHook[], listener: Listener): void {
  const deviceId = listener.deviceId;
  if (!deviceId) return;
  for (const hook of hooks) {
    try {
      Promise.resolve(hook(listener.userUUID, listener.profile, deviceId)).catch((error: any) => logger.debug(`Device hook failed: ${error?.message || error}`));
    } catch (error: any) {
      logger.debug(`Device hook failed: ${error?.message || error}`);
    }
  }
}

const listeners = new Map<string, Set<Listener>>();
const pending = new Map<string, Map<string, any>>();

const CHANNEL = 'jf:userdata';
const COMMANDS = 'jf:commands';
const SESSIONS = 'jf:sessions';
const LISTENING = 'jf:userdata:listening:';
const DEVICES = 'jf:devices:';
const CAPABILITIES = 'jf:capabilities:';
const ORIGIN = randomUUID();
const PUSH_PART = 100;
let subscribed = false;

function deliver(scope: string, list: any[]): void {
  for (const listener of listeners.get(scope) ?? []) {
    listener.send('UserDataChanged', { UserId: listener.userId, UserDataList: list });
  }
}

function subscribe(): void {
  if (subscribed || !redis) return;
  subscribed = true;
  const subscriber = redis.duplicate();
  subscriber.on('error', (error: Error) => logger.debug(`User data subscriber: ${error.message}`));
  subscriber.on('message', (channel: string, raw: string) => {
    try {
      const message = JSON.parse(raw);
      if (message?.o === ORIGIN || typeof message?.s !== 'string') return;
      if (channel === CHANNEL && Array.isArray(message.l)) deliver(message.s, message.l);
      else if (channel === COMMANDS && typeof message.d === 'string' && typeof message.t === 'string') command(message.s, message.d, message.t, message.p);
      else if (channel === SESSIONS) wakeSessions(message.s);
    } catch {
      /* not ours */
    }
  });
  subscriber.subscribe(CHANNEL, COMMANDS, SESSIONS).catch((error: Error) => {
    subscribed = false;
    subscriber.disconnect();
    logger.debug(`User data subscribe failed: ${error.message}`);
  });
}

function flush(scope: string): void {
  const held = pending.get(scope);
  pending.delete(scope);
  if (!held?.size) return;
  const list = [...held.values()];
  for (let i = 0; i < list.length; i += PUSH_PART) {
    const part = list.slice(i, i + PUSH_PART);
    deliver(scope, part);
    redis?.publish(CHANNEL, JSON.stringify({ o: ORIGIN, s: scope, l: part })).catch(() => undefined);
  }
}

function pingMs(): number {
  return envInt('JELLYFIN_SOCKET_PING_MS', 30000, 1000);
}

function detailsMs(): number {
  return envInt('JELLYFIN_DEVICE_DETAILS_DAYS', 7, 1) * 24 * 60 * 60 * 1000;
}

const TOKEN_DEVICE = 'jf:tokendevice:';
const DEVICE_NAME = 'jf:devicename:';
const tokenDevices = new LRUCache<string, string>({ max: 5000, ttl: detailsMs() });
const deviceNames = new LRUCache<string, string>({ max: 5000, ttl: detailsMs() });
const tokenKey = (token: string) => createHash('sha256').update(token).digest('hex').substring(0, 32);

interface ClientNames {
  deviceId: string;
  client: string;
  device: string;
  version: string;
}

// Names are kept per account, as any client can claim any device id.
function rememberDeviceNames(userUUID: string, info: ClientNames): void {
  const key = `${userUUID}:${info.deviceId}`;
  const names = JSON.stringify({ client: info.client.slice(0, 128), device: info.device.slice(0, 128), version: info.version.slice(0, 32) });
  if (deviceNames.get(key) === names) return;
  deviceNames.set(key, names);
  if (redis) redis.set(`${DEVICE_NAME}${key}`, names, 'PX', detailsMs()).catch(() => undefined);
}

export function rememberTokenDevice(userUUID: string, token: string | undefined, info: ClientNames): void {
  const deviceId = info.deviceId;
  if (!token || !deviceId || deviceId === 'unknown') return;
  if (info.client !== 'Unknown') rememberDeviceNames(userUUID, info);
  const key = tokenKey(token);
  if (tokenDevices.get(key) === deviceId) return;
  tokenDevices.set(key, deviceId);
  if (redis) redis.set(`${TOKEN_DEVICE}${key}`, deviceId, 'PX', detailsMs()).catch(() => undefined);
  for (const [scope, followers] of listeners) {
    for (const listener of followers) {
      if (listener.tokenKey !== key || listener.deviceId) continue;
      listener.deviceId = deviceId;
      markListening(scope, deviceId);
      fire(backHooks, listener);
    }
  }
}

async function tokenDevice(token: string): Promise<string | null> {
  const key = tokenKey(token);
  const held = tokenDevices.get(key);
  if (held) return held;
  if (!redis) return null;
  const stored = await redis.get(`${TOKEN_DEVICE}${key}`).catch(() => null);
  if (stored) tokenDevices.set(key, stored);
  return stored;
}

function maxFrameBytes(): number {
  const value = Number(require('../settingsService').getSetting('JELLYFIN_SOCKET_MAX_MESSAGE_KB'));
  return (Number.isFinite(value) && value >= 1 ? Math.floor(value) : 64) * 1024;
}

function markListening(scope: string, deviceId: string | null): void {
  const ttl = pingMs() * 3;
  redis?.set(`${LISTENING}${scope}`, '1', 'PX', ttl).catch(() => undefined);
  if (!deviceId || !redis) return;
  redis
    .multi()
    .hset(`${DEVICES}${scope}`, deviceId, String(Date.now()))
    .pexpire(`${DEVICES}${scope}`, ttl)
    .pexpire(`${CAPABILITIES}${scope}:${deviceId}`, detailsMs())
    .exec()
    .catch(() => undefined);
}

function command(scope: string, deviceId: string, MessageType: string, Data: any): number {
  let sent = 0;
  for (const listener of listeners.get(scope) ?? []) {
    if (listener.deviceId !== deviceId) continue;
    listener.send(MessageType, Data);
    sent++;
  }
  return sent;
}

export interface DeviceCapabilities {
  client: string;
  device: string;
  version: string;
  /** Left out when the client did not say, which is not the same as saying none or false. */
  playableMediaTypes?: string[];
  supportedCommands: string[];
  supportsMediaControl?: boolean;
}

export interface LiveDevice extends DeviceCapabilities {
  deviceId: string;
  lastSeen: number;
}

const localCapabilities = new LRUCache<string, DeviceCapabilities>({ max: 2000 });

const short = (value: unknown, size = 128): string => String(value ?? '').slice(0, size);
const shortList = (values: string[], count: number): string[] => values.slice(0, count).map((value) => short(value, 64));

export async function saveCapabilities(userUUID: string, profile: string, deviceId: string, details: DeviceCapabilities): Promise<void> {
  const key = `${userUUID}:${profile}:${deviceId}`;
  // A client names these itself, so what is kept of them is bounded.
  const capabilities: DeviceCapabilities = {
    ...details,
    client: short(details.client),
    device: short(details.device),
    version: short(details.version, 32),
    playableMediaTypes: details.playableMediaTypes && shortList(details.playableMediaTypes, 10),
    supportedCommands: shortList(details.supportedCommands, 100),
  };
  if (!redis) return void localCapabilities.set(key, capabilities, { ttl: detailsMs() });
  await redis.set(`${CAPABILITIES}${key}`, JSON.stringify(capabilities), 'PX', detailsMs()).catch(() => undefined);
}

export async function liveDevices(userUUID: string, profile: string): Promise<LiveDevice[]> {
  const scope = `${userUUID}:${profile}`;
  const now = Date.now();
  const seen = new Map<string, number>();
  for (const listener of listeners.get(scope) ?? []) if (listener.deviceId) seen.set(listener.deviceId, now);
  if (redis) {
    try {
      const stored: Record<string, string> = await redis.hgetall(`${DEVICES}${scope}`);
      const fresh = now - pingMs() * 3;
      for (const [deviceId, at] of Object.entries(stored)) {
        const time = Number(at);
        if (time > fresh && !seen.has(deviceId)) seen.set(deviceId, time);
      }
    } catch {
    }
  }
  const ids = [...seen.keys()];
  let stored: Array<string | null> = [];
  let named: Array<string | null> = [];
  if (redis && ids.length) {
    [stored, named] = await Promise.all([
      redis.mget(ids.map((id) => `${CAPABILITIES}${scope}:${id}`)).catch(() => []),
      redis.mget(ids.map((id) => `${DEVICE_NAME}${userUUID}:${id}`)).catch(() => []),
    ]);
  }
  const parse = (value: string | null | undefined): any => {
    try {
      return value ? JSON.parse(value) : undefined;
    } catch {
      return undefined;
    }
  };
  return ids.map((deviceId, i) => {
    const capabilities: DeviceCapabilities | undefined = parse(stored[i]) ?? localCapabilities.get(`${scope}:${deviceId}`);
    const names: Partial<ClientNames> | undefined = parse(named[i] ?? deviceNames.get(`${userUUID}:${deviceId}`));
    return {
      client: capabilities?.client ?? names?.client ?? 'Unknown',
      device: capabilities?.device ?? names?.device ?? 'Unknown',
      version: capabilities?.version ?? names?.version ?? '0.0.0',
      playableMediaTypes: capabilities?.playableMediaTypes,
      supportedCommands: capabilities?.supportedCommands ?? [],
      supportsMediaControl: capabilities?.supportsMediaControl,
      deviceId,
      lastSeen: seen.get(deviceId)!,
    };
  });
}

export async function sendToDevice(userUUID: string, profile: string, deviceId: string, MessageType: string, Data: any): Promise<boolean> {
  const scope = `${userUUID}:${profile}`;
  if (!(await liveDevices(userUUID, profile)).some((device) => device.deviceId === deviceId)) return false;
  command(scope, deviceId, MessageType, Data);
  redis?.publish(COMMANDS, JSON.stringify({ o: ORIGIN, s: scope, d: deviceId, t: MessageType, p: Data })).catch(() => undefined);
  return true;
}

/** Unlike sendToDevice, this does not first check that the device is live. */
export function pushToDevice(userUUID: string, profile: string, deviceId: string, MessageType: string, Data: any): void {
  const scope = `${userUUID}:${profile}`;
  command(scope, deviceId, MessageType, Data);
  redis?.publish(COMMANDS, JSON.stringify({ o: ORIGIN, s: scope, d: deviceId, t: MessageType, p: Data })).catch(() => undefined);
}

export async function hasListeners(userUUID: string, profile: string): Promise<boolean> {
  const scope = `${userUUID}:${profile}`;
  if (listeners.get(scope)?.size) return true;
  if (!redis) return false;
  try {
    return (await redis.exists(`${LISTENING}${scope}`)) === 1;
  } catch {
    return false;
  }
}

export function pushUserData(userUUID: string, profile: string, entries: any[]): void {
  if (!entries.length) return;
  const scope = `${userUUID}:${profile}`;
  let held = pending.get(scope);
  if (!held) {
    held = new Map();
    pending.set(scope, held);
    setTimeout(() => flush(scope), envInt('JELLYFIN_USERDATA_PUSH_DELAY_MS', 500, 0));
  }
  for (const entry of entries) held.set(entry.ItemId, entry);
}

type SessionsSource = (userUUID: string, profileId: string | null, headers: Record<string, string>) => Promise<any[]>;
let sessionsSource: SessionsSource | null = null;
const feeds = new Set<Listener>();

/** The session list a client follows over its socket, the one `GET /Sessions` answers. */
export function provideSessions(source: SessionsSource): void {
  sessionsSource = source;
}

function pushMinMs(): number {
  return envInt('JELLYFIN_SESSIONS_PUSH_MIN_MS', 1000, 250);
}

function refreshMs(): number {
  return envInt('JELLYFIN_SESSIONS_REFRESH_SECONDS', 15, 2) * 1000;
}

/** Leaves out the times that change on every read, so an unchanged list is not sent again. */
const sessionsKey = (sessions: any[]): string =>
  JSON.stringify(sessions, (key, value) => (key === 'LastActivityDate' || key === 'LastPlaybackCheckIn' ? undefined : value));

function queueSessions(listener: Listener, delay?: number): void {
  const feed = listener.feed;
  if (!feed || feed.timer) return;
  const wait = delay ?? Math.max(0, feed.sentAt + feed.gapMs - Date.now());
  feed.timer = setTimeout(() => {
    feed.timer = null;
    void sendSessions(listener, feed);
  }, wait);
}

async function sendSessions(listener: Listener, feed: SessionFeed): Promise<void> {
  if (feed.busy) {
    feed.again = true;
    return;
  }
  feed.busy = true;
  feed.sentAt = Date.now();
  try {
    // A sign-out ends what the socket may still be told.
    const session = listener.token ? await readTokenSession(listener.token) : null;
    if (session?.userUUID !== listener.userUUID) {
      stopSessions(listener);
      return;
    }
    const sessions = await sessionsSource!(listener.userUUID, listener.profileId, listener.headers);
    const key = sessionsKey(sessions);
    if (listener.feed === feed && key !== feed.last) {
      feed.last = key;
      listener.send('Sessions', sessions);
    }
  } catch (error: any) {
    logger.debug(`Session list push failed: ${error?.message || error}`);
  } finally {
    feed.busy = false;
    if (feed.again && listener.feed === feed) {
      feed.again = false;
      queueSessions(listener);
    }
  }
}

/** `Data` is "initial delay,interval" in milliseconds; the list is sent when it changes, no more often than the interval. */
function startSessions(listener: Listener, data: unknown): void {
  if (!sessionsSource) return;
  stopSessions(listener);
  const [initial, interval] = String(data ?? '').split(',').map((part) => Number(part));
  const feed: SessionFeed = {
    gapMs: Math.max(pushMinMs(), Number.isFinite(interval) ? interval : 0),
    sentAt: 0,
    last: null,
    timer: null,
    // A device that stops reporting drops off the list without telling anyone.
    refresh: setInterval(() => queueSessions(listener), refreshMs()),
    busy: false,
    again: false,
  };
  listener.feed = feed;
  feeds.add(listener);
  queueSessions(listener, Number.isFinite(initial) ? Math.min(Math.max(initial, 0), refreshMs()) : 0);
}

function stopSessions(listener: Listener): void {
  const feed = listener.feed;
  if (!feed) return;
  if (feed.timer) clearTimeout(feed.timer);
  clearInterval(feed.refresh);
  listener.feed = undefined;
  feeds.delete(listener);
}

/** Has this process's clients that follow an account's sessions read them again. */
export function wakeSessions(userUUID: unknown): void {
  if (!feeds.size || typeof userUUID !== 'string') return;
  for (const listener of feeds) if (listener.userUUID === userUUID) queueSessions(listener);
}

/** Tells the other processes an account's sessions changed, once the change is stored where they read it. */
export function announceSessions(userUUID: string): void {
  redis?.publish(SESSIONS, JSON.stringify({ o: ORIGIN, s: userUUID })).catch(() => undefined);
}

async function historyOf(userUUID: string, profileId: string | null): Promise<string> {
  if (!profileId) return '';
  try {
    const { loadConfig } = require('./context');
    const config = await loadConfig({ jellyfin: { userUUID, profileId } });
    return config ? profileKey(config) : profileId;
  } catch {
    return profileId;
  }
}

/**
 * The official clients open this straight after signing in and log an error for
 * the lifetime of the session when it is missing. It carries `UserDataChanged`
 * for each watch state written here.
 */
function pathUser(segment: string): string {
  const { isAliasFeatureEnabled, resolveAliasSync } = require('../aliasResolver');
  const { looksLikeAlias } = require('../userAliases');
  if (!isAliasFeatureEnabled() || !looksLikeAlias(segment)) return segment;
  return resolveAliasSync(segment.toLowerCase()) ?? segment;
}

export function attachJellyfinSocket(server: any): void {
  const perUser = new Map<string, number>();
  const maxPerUser = envInt('JELLYFIN_SOCKETS_PER_USER', 16, 1);

  server.on('upgrade', async (req: any, socket: any, _head: Buffer) => {
    const url = String(req.url ?? '');
    const match = PATH.exec(url);
    if (!match) return;

    const query = new URLSearchParams(url.split('?')[1] ?? '');
    const { parseMediaBrowserHeader } = require('./context');
    const header = parseMediaBrowserHeader(req.headers.authorization || req.headers['x-emby-authorization']);
    const token = header.token || req.headers['x-emby-token'] || req.headers['x-mediabrowser-token'] || query.get('api_key') || query.get('ApiKey') || undefined;
    const deviceId: string | null = query.get('deviceId') || query.get('DeviceId') || header.deviceid || (token ? await tokenDevice(token) : null) || null;
    const key = req.headers['sec-websocket-key'];

    if (!key) {
      reject(socket, 400, 'Bad Request');
      return;
    }

    let session: { userUUID: string; profileId: string | null } | null = null;
    try {
      session = await readTokenSession(token ?? undefined);
    } catch {
      reject(socket, 503, 'Service Unavailable');
      return;
    }

    const userUUID = session?.userUUID;
    if (!session || !userUUID || userUUID !== pathUser(decodeURIComponent(match[1]))) {
      reject(socket, 401, 'Unauthorized');
      return;
    }

    if ((perUser.get(userUUID) ?? 0) >= maxPerUser) {
      reject(socket, 429, 'Too Many Requests');
      return;
    }

    const profile = await historyOf(userUUID, session.profileId);
    const scope = `${userUUID}:${profile}`;
    if (socket.destroyed) return;

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept(String(key))}\r\n\r\n`
    );

    perUser.set(userUUID, (perUser.get(userUUID) ?? 0) + 1);
    socket.setTimeout(0);
    socket.setNoDelay(true);

    const send = (MessageType: string, Data: any = null) => {
      if (!socket.destroyed) socket.write(textFrame(JSON.stringify({ MessageType, MessageId: randomUUID().replace(/-/g, ''), Data })));
    };

    const headers: Record<string, string> = {};
    for (const name of ['authorization', 'x-emby-authorization', 'user-agent']) {
      if (typeof req.headers[name] === 'string') headers[name] = req.headers[name];
    }
    const listener: Listener = {
      userId: dashedGuid(profileUserId(userUUID, session.profileId)),
      userUUID,
      profile,
      profileId: session.profileId,
      deviceId,
      token: token ?? undefined,
      tokenKey: token ? tokenKey(token) : undefined,
      headers,
      send,
    };
    let followers = listeners.get(scope);
    if (!followers) {
      followers = new Set();
      listeners.set(scope, followers);
    }
    followers.add(listener);
    subscribe();
    markListening(scope, deviceId);
    fire(backHooks, listener);
    wakeSessions(userUUID);

    send('ForceKeepAlive', 60);
    let heardAt = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - heardAt > pingMs() * 3) {
        socket.destroy();
        return;
      }
      send('KeepAlive');
      if (!socket.destroyed) socket.write(Buffer.from([0x89, 0x00]));
      markListening(scope, listener.deviceId);
      // Another replica may since have learnt which device this token belongs to.
      if (!listener.deviceId && token) {
        void tokenDevice(token).then((found) => {
          if (!found || listener.deviceId || socket.destroyed) return;
          listener.deviceId = found;
          markListening(scope, found);
          fire(backHooks, listener);
        });
      }
    }, pingMs());

    const maxPending = maxFrameBytes();
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      heardAt = Date.now();
      pending = Buffer.concat([pending, chunk]);

      for (;;) {
        const frame = readFrame(pending);
        if (!frame) break;
        pending = pending.subarray(frame.size);

        if (frame.opcode === 0x8) {
          // Echoed so the client sees a clean close rather than a dropped one.
          socket.write(Buffer.from([0x88, 0x02, 0x03, 0xe8]));
          socket.end();
          return;
        }
        if (frame.opcode === 0x9) {
          socket.write(Buffer.from([0x8a, 0x00]));
          continue;
        }
        if (frame.opcode !== 0x1) continue;

        try {
          const message = JSON.parse(frame.payload.toString('utf8'));
          if (message?.MessageType === 'KeepAlive') send('KeepAlive');
          else if (message?.MessageType === 'SessionsStart') startSessions(listener, message.Data);
          else if (message?.MessageType === 'SessionsStop') stopSessions(listener);
        } catch {
          // A client is free to send anything; nothing here depends on it.
        }
      }
      if (pending.length > maxPending) socket.destroy();
    });

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearInterval(timer);
      stopSessions(listener);
      const held = listeners.get(scope);
      held?.delete(listener);
      if (held && held.size === 0) listeners.delete(scope);
      const gone = listener.deviceId;
      if (gone && ![...(held ?? [])].some((other) => other.deviceId === gone)) {
        localCapabilities.delete(`${scope}:${gone}`);
        redis?.hdel(`${DEVICES}${scope}`, gone).then(() => announceSessions(userUUID as string)).catch(() => undefined);
        fire(goneHooks, listener);
      }
      wakeSessions(userUUID);
      const left = (perUser.get(userUUID as string) ?? 1) - 1;
      if (left <= 0) perUser.delete(userUUID as string);
      else perUser.set(userUUID as string, left);
    };

    socket.on('close', release);
    socket.on('error', release);
  });

  logger.debug('Jellyfin websocket attached');
}
