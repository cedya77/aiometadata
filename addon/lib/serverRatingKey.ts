// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { imageProxySigningSecret, proxyArtUrlVouched } from './posterCache/proxyArt';

// The server's own RPDB key, for people who picked RPDB and have no key. Links carry the placeholder, never the key.

export const RPDB_PLACEHOLDER = '{rpdb_key}';

/** An image of RPDB's and nothing else there, so the key is sent to no other host and opens no account page. */
const RPDB_IMAGE = /^https:\/\/api\.ratingposterdb\.com\/\{rpdb_key\}\/(?:imdb|tmdb|tvdb)\/(?:[\w=,:+~-]+\/)+[\w-]+\.(?:jpg|jpeg|png|webp)(?:\?[\w=&.,-]*)?$/;

const RPDB_ADDRESS = `https://api.ratingposterdb.com/${RPDB_PLACEHOLDER}/`;

/** What stands for the key in a pattern of someone without one: only RPDB's own address may have the server's. */
export function rpdbStandIn(pattern: string): string {
  return pattern.startsWith(RPDB_ADDRESS) && serverRpdbKey() ? RPDB_PLACEHOLDER : '';
}

export function serverRpdbKey(): string {
  return String(process.env.RPDB_API_KEY || process.env.BUILT_IN_RPDB_API_KEY || '').trim();
}

export function needsServerKey(url: unknown): boolean {
  return typeof url === 'string' && url.includes(RPDB_PLACEHOLDER);
}

export function takesServerKey(url: string): boolean {
  return RPDB_IMAGE.test(url);
}

/** The address to fetch for a link, with the server's key in place. Null when the link may not have it. */
export function withServerKey(url: string, sig: unknown): string | null {
  if (!needsServerKey(url)) return url;
  const key = serverRpdbKey();
  if (!key || !takesServerKey(url)) return null;
  if (imageProxySigningSecret() && !proxyArtUrlVouched(url, sig)) return null;
  return url.replace(RPDB_PLACEHOLDER, () => encodeURIComponent(key));
}
