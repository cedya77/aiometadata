// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { uncompress as lz4Uncompress } from 'lz4-napi';

const HEADER = Buffer.from('AIOMC1:ZST:', 'ascii');
// Written before zstd; still decoded so existing Redis keys and cold-store rows stay readable.
const LZ4_HEADER = Buffer.from('AIOMC1:LZ4:', 'ascii');
const DEFAULT_MIN_BYTES = 2 * 1024;
const ZSTD_LEVEL = 1;
// Larger inputs go to Bun's thread pool so one big payload cannot stall the event loop.
const ASYNC_ABOVE_BYTES = 64 * 1024;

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

function startsWith(value: Buffer, header: Buffer): boolean {
  return value.length > header.length && value.subarray(0, header.length).equals(header);
}

function hasCompressionHeader(value: Buffer | string | null | undefined): boolean {
  return Buffer.isBuffer(value) && (startsWith(value, HEADER) || startsWith(value, LZ4_HEADER));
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

  const input = Buffer.from(json);
  const compressed = jsonBytes > ASYNC_ABOVE_BYTES
    ? await Bun.zstdCompress(input, { level: ZSTD_LEVEL })
    : Bun.zstdCompressSync(input, { level: ZSTD_LEVEL });
  return Buffer.concat([HEADER, compressed]);
}

async function decodeCacheText(payload: Uint8Array | string | null | undefined): Promise<string | null> {
  if (payload === null || payload === undefined) return null;

  const buffer = typeof payload === 'string'
    ? Buffer.from(payload, 'utf8')
    : Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);

  if (startsWith(buffer, HEADER)) {
    const body = buffer.subarray(HEADER.length);
    const decompressed = body.length > ASYNC_ABOVE_BYTES ? await Bun.zstdDecompress(body) : Bun.zstdDecompressSync(body);
    return Buffer.from(decompressed.buffer, decompressed.byteOffset, decompressed.byteLength).toString('utf8');
  }
  if (startsWith(buffer, LZ4_HEADER)) {
    return (await lz4Uncompress(buffer.subarray(LZ4_HEADER.length))).toString('utf8');
  }
  return buffer.toString('utf8');
}

async function decodeCachePayload(payload: Uint8Array | string | null | undefined): Promise<any> {
  const text = await decodeCacheText(payload);
  return text === null ? null : JSON.parse(text);
}

export {
  DEFAULT_MIN_BYTES,
  HEADER,
  LZ4_HEADER,
  decodeCachePayload,
  decodeCacheText,
  encodeCachePayload,
  hasCompressionHeader,
};
