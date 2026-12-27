// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
//
// Every package the product distributes: the server's production dependencies,
// and the ones Vite bundles into the frontend, which are devDependencies so the
// container leaves them out. The latter are read from the imports in configure/src.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*(?:\/\*.*?\*\/\s*)?)['"]((?:@[\w.-]+\/)?[\w.-]+)(?:\/[^'"]*)?['"]/g;

function resolve(packages, from, name) {
  for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf('/node_modules/')))) {
    const path = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (packages[path]) return path;
    if (!base) return null;
  }
}

/** The [path, package] entries of the lockfile that ship. */
export function shippedPackages(root) {
  const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const source = join(root, 'configure', 'src');
  const queue = [];
  for (const file of readdirSync(source, { recursive: true })) {
    if (!/\.(?:[jt]sx?|css)$/.test(file)) continue;
    for (const [, name] of readFileSync(join(source, file), 'utf8').matchAll(IMPORT)) queue.push(resolve(packages, '', name));
  }

  const bundled = new Set();
  while (queue.length) {
    const path = queue.pop();
    if (!path || bundled.has(path)) continue;
    bundled.add(path);
    const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } = packages[path];
    const peers = Object.keys(peerDependencies ?? {}).filter((name) => !peerDependenciesMeta?.[name]?.optional);
    for (const name of [...Object.keys({ ...dependencies, ...optionalDependencies }), ...peers]) queue.push(resolve(packages, path, name));
  }
  return Object.entries(packages).filter(([path, pkg]) => path && (!pkg.dev || bundled.has(path)));
}
