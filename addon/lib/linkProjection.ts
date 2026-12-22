// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
function getConfiguredHost(): string | null {
  if (!process.env.HOST_NAME) return null;
  return process.env.HOST_NAME.startsWith('http')
    ? process.env.HOST_NAME
    : `https://${process.env.HOST_NAME}`;
}

function buildStremioManifestUrl(userUUID?: string | null): string | null {
  const host = getConfiguredHost();
  if (!host) return null;
  const manifestPath = userUUID ? `stremio/${userUUID}/manifest.json` : 'manifest.json';
  return `${host}/${manifestPath}`;
}

function rewriteDiscoverManifestUrl(url: string, userUUID?: string | null): string {
  const prefix = 'stremio:///discover/';
  if (typeof url !== 'string' || !url.startsWith(prefix)) return url;

  const rest = url.slice(prefix.length);
  const separatorIndex = rest.indexOf('/');
  if (separatorIndex === -1) return url;

  const manifestUrl = buildStremioManifestUrl(userUUID);
  if (!manifestUrl) return url;

  return `${prefix}${encodeURIComponent(manifestUrl)}${rest.slice(separatorIndex)}`;
}

interface Link {
  url?: string;
  [key: string]: any;
}

function rewriteLinkDiscoverManifestUrl(link: Link, userUUID?: string | null): Link {
  if (!link || typeof link !== 'object') return link;
  if (!Object.prototype.hasOwnProperty.call(link, 'url')) return { ...link };
  return {
    ...link,
    url: rewriteDiscoverManifestUrl(link.url!, userUUID),
  };
}

function canonicalizeLinksForCache(links: Link[]): Link[] {
  if (!Array.isArray(links)) return links;
  return links.map(link => rewriteLinkDiscoverManifestUrl(link, null));
}

function applyLinksUserScopeProjection(
  meta: any,
  config: { userUUID?: string | null; addonIdentifier?: string | null }
): any {
  if (!Array.isArray(meta?.links)) return meta;
  const identifier = config.addonIdentifier || config.userUUID;
  meta.links = meta.links.map((link: Link) => rewriteLinkDiscoverManifestUrl(link, identifier));
  return meta;
}

const DISCOVER_PREFIX = 'stremio:///discover/';

interface ReaderManifest {
  /** Discover links into this instance's addon start with this. */
  own: string;
  /** The reader's manifest address as those links carry it. */
  reader: string;
}

/** Worked out once per page rather than once per link. */
function discoverManifestFor(userUUID?: string | null): ReaderManifest | null {
  const host = getConfiguredHost();
  const built = buildStremioManifestUrl(userUUID);
  return host && built ? { own: `${DISCOVER_PREFIX}${encodeURIComponent(`${host}/`)}`, reader: encodeURIComponent(built) } : null;
}

/**
 * Points a stored row's links into this instance's addon at one reader's
 * manifest. Links to other addons are kept, and a row with nothing to change is
 * not copied.
 */
function scopeLinksToManifest(links: Link[], manifest: ReaderManifest | null): Link[] {
  if (!manifest || !Array.isArray(links) || links.length === 0) return links;
  let scoped: Link[] | null = null;
  for (let index = 0; index < links.length; index++) {
    const link = links[index];
    const url = link?.url;
    if (typeof url !== 'string' || !url.startsWith(manifest.own)) continue;
    const separator = url.indexOf('/', DISCOVER_PREFIX.length);
    if (separator === -1) continue;
    const next = `${DISCOVER_PREFIX}${manifest.reader}${url.slice(separator)}`;
    if (next === url) continue;
    scoped ??= links.slice();
    scoped[index] = { ...link, url: next };
  }
  return scoped ?? links;
}

module.exports = {
  discoverManifestFor,
  scopeLinksToManifest,
  buildStremioManifestUrl,
  rewriteDiscoverManifestUrl,
  canonicalizeLinksForCache,
  applyLinksUserScopeProjection,
};
