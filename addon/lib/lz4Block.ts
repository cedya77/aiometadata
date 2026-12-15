// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
/**
 * Decodes lz4-napi's `compress` output (a 4-byte little-endian size, then one LZ4
 * block) into text through one reused buffer, so a cache read makes no Buffer of
 * its own. Only well-formed blocks are accepted; anything else throws
 * Lz4BlockError for the caller to hand to lz4-napi.
 */
const SIZE_PREFIX = 4;
// A scratch buffer above this is used for the one call that needed it and then dropped.
const MAX_RETAINED = 2 * 1024 * 1024;
// Our own cap: a larger value is left to lz4-napi, as before.
const MAX_DECODED = 512 * 1024 * 1024;
// One input byte can stand for at most 255 output bytes (a length byte of 255),
// so a declared size beyond this is corrupt and is refused before allocating.
const MAX_RATIO = 255;

const EMPTY = Buffer.alloc(0);
let scratch: Buffer | null = null;

function scratchOf(size: number): Buffer {
  if (size === 0) return EMPTY;
  if (scratch && scratch.length >= size) return scratch;
  // Grows by doubling, so slowly rising sizes don't reallocate every time.
  // Unpooled: a pooled slice would keep a shared 8 KB slab alive, and nothing here is small.
  const grown = Math.min(Math.max((scratch?.length ?? 0) * 2, 64 * 1024), MAX_RETAINED);
  return Buffer.allocUnsafeSlow(Math.max(size, grown));
}

// Kept only once a decode into it has succeeded, so a corrupt value can't leave a large one behind.
function keep(buffer: Buffer): void {
  if (buffer !== scratch && buffer !== EMPTY && buffer.length <= MAX_RETAINED) scratch = buffer;
}

class Lz4BlockError extends Error {
  constructor(message: string) {
    super(`LZ4 block: ${message}`);
    this.name = 'Lz4BlockError';
  }
}

function decodeBlock(src: Uint8Array, start: number, end: number, dst: Uint8Array, dstEnd: number): number {
  let s = start;
  let d = 0;
  for (;;) {
    if (s >= end) throw new Lz4BlockError('block ends without its last literals');
    const token = src[s++];

    let literals = token >>> 4;
    if (literals === 15) {
      let byte;
      do {
        if (s >= end) throw new Lz4BlockError('literal length runs past the input');
        byte = src[s++];
        literals += byte;
      } while (byte === 255);
    }
    if (s + literals > end) throw new Lz4BlockError('literals run past the input');
    if (d + literals > dstEnd) throw new Lz4BlockError('literals run past the declared size');
    if (literals < 32) {
      for (let i = 0; i < literals; i++) dst[d + i] = src[s + i];
    } else {
      dst.set(src.subarray(s, s + literals), d);
    }
    s += literals;
    d += literals;

    // The last sequence carries literals only; every other one is followed by a match.
    if (s === end) return d;

    if (s + 2 > end) throw new Lz4BlockError('match offset runs past the input');
    const offset = src[s] | (src[s + 1] << 8);
    s += 2;
    if (offset === 0 || offset > d) throw new Lz4BlockError('match offset points before the output');

    let length = token & 15;
    if (length === 15) {
      let byte;
      do {
        if (s >= end) throw new Lz4BlockError('match length runs past the input');
        byte = src[s++];
        length += byte;
      } while (byte === 255);
    }
    length += 4;
    if (d + length > dstEnd) throw new Lz4BlockError('match runs past the declared size');

    let from = d - offset;
    if (offset >= length) {
      if (length < 32) {
        for (let i = 0; i < length; i++) dst[d + i] = dst[from + i];
      } else {
        dst.copyWithin(d, from, from + length);
      }
      d += length;
    } else {
      // Overlapping copy: a short run repeated, byte by byte as LZ4 defines it.
      const stop = d + length;
      while (d < stop) dst[d++] = dst[from++];
    }
  }
}

/**
 * Decodes one size-prefixed LZ4 block from `input[offset..]` to UTF-8 text.
 * Throws Lz4BlockError on anything malformed, so a caller can fall back.
 */
function decodeLz4BlockText(input: Uint8Array, offset = 0): string {
  if (!Number.isInteger(offset) || offset < 0) throw new Lz4BlockError('bad offset');
  if (input.length - offset < SIZE_PREFIX) throw new Lz4BlockError('input shorter than its size prefix');
  const size = (input[offset] | (input[offset + 1] << 8) | (input[offset + 2] << 16) | (input[offset + 3] << 24)) >>> 0;
  const blockStart = offset + SIZE_PREFIX;
  if (size > MAX_DECODED) throw new Lz4BlockError(`declared size ${size} is too large`);
  if (size > (input.length - blockStart) * MAX_RATIO) {
    throw new Lz4BlockError(`declared size ${size} is more than the block can hold`);
  }

  const out = scratchOf(size);
  const written = decodeBlock(input, blockStart, input.length, out, size);
  if (written !== size) throw new Lz4BlockError(`decoded ${written} bytes, declared ${size}`);
  keep(out);
  return out.toString('utf8', 0, size);
}

export { decodeLz4BlockText, Lz4BlockError };
