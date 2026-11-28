// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

// bcrypt reads only the first 72 bytes; Bun pre-hashes longer secrets instead,
// which no existing hash would match, so they are cut the way bcrypt cuts them.
function bcryptKey(secret: string): Buffer {
  return Buffer.from(secret, 'utf8').subarray(0, 72);
}

export function hashBcrypt(secret: string, cost: number): Promise<string> {
  return Bun.password.hash(bcryptKey(secret), { algorithm: 'bcrypt', cost });
}

/** False for a wrong secret and for anything that is not a bcrypt hash. */
export async function verifyBcrypt(secret: string, hash: string): Promise<boolean> {
  try {
    return await Bun.password.verify(bcryptKey(secret), hash, 'bcrypt');
  } catch {
    return false;
  }
}
