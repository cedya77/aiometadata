// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { compress, uncompress } from 'lz4-napi';
import { decodeLz4BlockText } from './lz4Block';

const HEADER_TEXT = 'AIOMC1:LZ4:';
const HEADER = Buffer.from(HEADER_TEXT, 'ascii');
// Larger values decode off the main thread, so one read can't hold up the event loop.
const MAIN_THREAD_DECODE_MAX = 1024 * 1024;
const DEFAULT_MIN_BYTES = 2 * 1024;

function parseMinBytes(): number {
  const raw = process.env.CACHE_COMPRESSION_MIN_BYTES;
  const parsed = Number.parseInt(raw || '', 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_MIN_BYTES;
  }
  return parsed;
}

function isCompressionEnabled(): boolean {
  return process.env.CACHE_COMPRESSION_ENABLED !== 'false';
}

function hasCompressionHeader(value: Buffer | string | null | undefined): boolean {
  return Buffer.isBuffer(value)
    && value.length > HEADER.length
    && value.subarray(0, HEADER.length).equals(HEADER);
}

type EncodeCachePayloadOptions = {
  compressionEnabled?: boolean;
};

async function encodeCachePayload(
  value: unknown,
  options?: EncodeCachePayloadOptions,
): Promise<string | Buffer> {
  const json = JSON.stringify(value);
  const jsonBytes = Buffer.byteLength(json);
  const compressionEnabled = options?.compressionEnabled ?? isCompressionEnabled();

  if (!compressionEnabled || jsonBytes < parseMinBytes()) {
    return json;
  }

  const compressed = await compress(json);
  return Buffer.concat([HEADER, compressed]);
}

async function decodeCacheText(payload: Buffer | string | null | undefined): Promise<string | null> {
  if (payload === null || payload === undefined) return null;
  if (typeof payload === 'string' && !payload.startsWith(HEADER_TEXT)) return payload;

  const buffer = Buffer.isBuffer(payload)
    ? payload
    : Buffer.from(String(payload), 'utf8');

  if (!hasCompressionHeader(buffer)) {
    return buffer.toString('utf8');
  }

  if (buffer.length >= HEADER.length + 4 && buffer.readUInt32LE(HEADER.length) <= MAIN_THREAD_DECODE_MAX) {
    try {
      return decodeLz4BlockText(buffer, HEADER.length);
    } catch {
      // lz4-napi gives a malformed value the same result it always did.
    }
  }
  const decompressed = await uncompress(buffer.subarray(HEADER.length));
  return decompressed.toString('utf8');
}

async function decodeCachePayload(payload: Buffer | string | null | undefined): Promise<any> {
  const text = await decodeCacheText(payload);
  return text === null ? null : JSON.parse(text);
}

export {
  DEFAULT_MIN_BYTES,
  HEADER,
  decodeCachePayload,
  decodeCacheText,
  encodeCachePayload,
  hasCompressionHeader,
};
