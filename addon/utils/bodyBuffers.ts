// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

// Response bodies are encoded into buffers kept here between responses, so a busy
// instance doesn't allocate a new one per response for the garbage collector.
const MIN_SIZE = 64 * 1024;
const MAX_POOLED_SIZE = 4 * 1024 * 1024;
const MAX_RETAINED_BYTES = 16 * 1024 * 1024;

const free = new Map<number, Buffer[]>();
let retainedBytes = 0;

function sizeClass(bytes: number): number {
  let size = MIN_SIZE;
  while (size < bytes) size *= 2;
  return size;
}

/** A buffer of at least `bytes`, from the pool when one is free. */
function takeBodyBuffer(bytes: number): Buffer {
  if (bytes > MAX_POOLED_SIZE) return Buffer.allocUnsafeSlow(bytes);
  const size = sizeClass(bytes);
  const pooled = free.get(size)?.pop();
  if (pooled) {
    retainedBytes -= size;
    return pooled;
  }
  // Unpooled: a slice of Node's shared slab would keep the whole slab alive.
  return Buffer.allocUnsafeSlow(size);
}

/** Hands a buffer back once nothing can read it any more. */
function returnBodyBuffer(buffer: Buffer): void {
  const size = buffer.length;
  if (size > MAX_POOLED_SIZE || sizeClass(size) !== size) return;
  if (retainedBytes + size > MAX_RETAINED_BYTES) return;
  let list = free.get(size);
  if (!list) free.set(size, (list = []));
  list.push(buffer);
  retainedBytes += size;
}

export { returnBodyBuffer, takeBodyBuffer };
