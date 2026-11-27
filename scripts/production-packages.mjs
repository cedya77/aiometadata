// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
//
// Lists every package reachable from package.json "dependencies" through
// bun.lock, with its license read from the installed package.json.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// bun.lock is JSON with trailing commas.
function readBunLock(root) {
  const text = readFileSync(join(root, 'bun.lock'), 'utf8');
  return JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'));
}

// "express/@types/node/debug" -> ["express", "@types/node", "debug"]
function segments(key) {
  const parts = key.split('/');
  const out = [];
  for (let i = 0; i < parts.length; i++) out.push(parts[i].startsWith('@') ? `${parts[i]}/${parts[++i]}` : parts[i]);
  return out;
}

// Node-style lookup: the nearest nested copy first, then each parent, then the top level.
function resolve(packages, fromKey, dep) {
  const chain = fromKey ? segments(fromKey) : [];
  for (let i = chain.length; i >= 0; i--) {
    const key = [...chain.slice(0, i), dep].join('/');
    if (packages[key]) return key;
  }
  return null;
}

export function productionPackages(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const { packages } = readBunLock(root);
  const seen = new Set();
  const queue = Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies })
    .map((dep) => resolve(packages, '', dep))
    .filter(Boolean);

  while (queue.length) {
    const key = queue.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = packages[key][2] || {};
    const deps = { ...meta.dependencies, ...meta.optionalDependencies, ...meta.peerDependencies };
    for (const dep of Object.keys(deps)) {
      const next = resolve(packages, key, dep);
      if (next && !seen.has(next)) queue.push(next);
    }
  }

  return [...seen].map((key) => {
    const spec = packages[key][0];
    const at = spec.lastIndexOf('@');
    const name = spec.slice(0, at);
    const dir = join(root, 'node_modules', ...segments(key).flatMap((s, i) => (i ? ['node_modules', s] : [s])));
    const installed = existsSync(join(dir, 'package.json'));
    const license = installed ? JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).license : undefined;
    return { name, version: spec.slice(at + 1), dir, installed, license: typeof license === 'string' ? license : null };
  });
}
