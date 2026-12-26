// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { createHash } from 'crypto';
import consola from 'consola';
import { ImageQueueFull, inImageSlot } from '../posterCache/resize';

const database: any = require('../database');
const logger = consola.withTag('Pictures');

const PICTURE_ROUTE = '/api/avatars/';
const PICTURE_PATH = /^\/api\/avatars\/([0-9a-f]{64})$/;
const DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_PICTURE_BYTES = 64 * 1024;
const MAX_PICTURE_CHARS = Math.ceil(MAX_PICTURE_BYTES / 3) * 4 + 32;
const MAX_PICTURES = 50;
const PICTURE_SIDE = 256;
const MAX_PIXELS = 2048 * 2048;
const FORMATS = ['png', 'jpeg', 'webp'];
const NOT_A_PICTURE = 'A profile picture has to be a JPEG, PNG or WebP image';
const UNUSED_KEEP_MS = 60 * 60 * 1000;

interface AvatarField {
  holder: any;
  key: 'jellyfinUserAvatar' | 'avatar';
  value: string;
}

function avatarFields(config: any): AvatarField[] {
  const users = Array.isArray(config?.jellyfinUsers) ? config.jellyfinUsers : [];
  return [
    { holder: config, key: 'jellyfinUserAvatar' as const },
    ...users.map((holder: any) => ({ holder, key: 'avatar' as const })),
  ]
    .map(({ holder, key }) => ({ holder, key, value: holder?.[key] }))
    .filter((field): field is AvatarField => typeof field.value === 'string');
}

export function pictureUploadsEnabled(): boolean {
  const value = require('../settingsService').getSetting('JELLYFIN_PICTURE_UPLOADS_ENABLED');
  return String(value).trim().toLowerCase() === 'true';
}

const isUpload = (value: string): boolean => /^\s*data:/i.test(value);

function hashOf(value: string): string | null {
  return PICTURE_PATH.exec(value)?.[1] ?? null;
}

export function isPicturePath(value: unknown): value is string {
  return typeof value === 'string' && PICTURE_PATH.test(value);
}

async function redraw(data: Buffer): Promise<Buffer | null> {
  const sharp = require('sharp');
  try {
    const source = sharp(data, { limitInputPixels: MAX_PIXELS });
    if (!FORMATS.includes((await source.metadata()).format)) return null;
    return await source.autoOrient().resize(PICTURE_SIDE, PICTURE_SIDE, { fit: 'cover' }).webp({ quality: 85 }).toBuffer();
  } catch {
    return null;
  }
}

async function readUpload(value: string): Promise<Buffer | string> {
  if (value.length > MAX_PICTURE_CHARS) return `A profile picture can be at most ${MAX_PICTURE_BYTES / 1024} KB`;
  const encoded = DATA_URL.exec(value)?.[1];
  if (!encoded) return NOT_A_PICTURE;
  const data = Buffer.from(encoded, 'base64');
  if (data.length > MAX_PICTURE_BYTES) return `A profile picture can be at most ${MAX_PICTURE_BYTES / 1024} KB`;
  return (await inImageSlot(() => redraw(data), data.length)) ?? NOT_A_PICTURE;
}

export async function pictureProblem(config: any, stored?: any): Promise<string | null> {
  const known = new Set(avatarFields(stored).map((field) => field.value));
  const values = avatarFields(config).map((field) => field.value);
  const uploads = new Set(values.filter((value) => isUpload(value) && !known.has(value)));
  if (uploads.size && !pictureUploadsEnabled()) return 'Uploading profile pictures is switched off on this server';
  if (new Set([...uploads, ...values.filter(isPicturePath)]).size > MAX_PICTURES) return `A configuration can hold at most ${MAX_PICTURES} uploaded pictures`;
  try {
    for (const upload of uploads) {
      const picture = await readUpload(upload);
      if (typeof picture === 'string') return picture;
    }
  } catch (error) {
    if (error instanceof ImageQueueFull) return 'The server is busy with other images. Save again in a moment';
    throw error;
  }
  return null;
}

async function storeUpload(userUUID: string, value: string): Promise<string | null> {
  const picture = await readUpload(value);
  if (typeof picture === 'string') return null;
  const hash = createHash('sha256').update(picture).digest('hex');
  await database.savePicture(userUUID, hash, 'image/webp', picture.toString('base64'));
  return `${PICTURE_ROUTE}${hash}`;
}

export async function securePictures(userUUID: string, config: any): Promise<void> {
  // A slower save may still write back the pictures this one replaces.
  await database.notePicturesUsed(userUUID);
  if (!pictureUploadsEnabled()) {
    for (const { holder, key, value } of avatarFields(config)) if (isUpload(value)) delete holder[key];
    return;
  }
  const paths = new Map<string, string | null | false>();
  for (const { holder, key, value } of avatarFields(config)) {
    const hash = hashOf(value);
    if (!hash && !isUpload(value)) continue;
    if (!paths.has(value)) paths.set(value, hash ? (await database.adoptPicture(userUUID, hash)) && value : await storeUpload(userUUID, value));
    const path = paths.get(value);
    if (path) holder[key] = path;
    else delete holder[key];
  }
}

export async function dropUnusedPictures(userUUID: string): Promise<void> {
  await database.deleteUnusedPictures(userUUID, Date.now() - UNUSED_KEEP_MS)
    .catch((error: any) => logger.warn(`Unused pictures of ${userUUID} were not deleted: ${error?.message || error}`));
}

export async function sendPicture(res: any, value: string, cacheControl: string): Promise<void> {
  const hash = pictureUploadsEnabled() ? hashOf(value) : null;
  const picture = hash ? await database.getPicture(hash).catch(() => undefined) : null;
  if (!picture) {
    res.status(picture === undefined ? 503 : 404).set('Cache-Control', 'no-store').end();
    return;
  }
  res.set({
    'Content-Type': picture.mime,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
  });
  res.send(Buffer.from(picture.data, 'base64'));
}
