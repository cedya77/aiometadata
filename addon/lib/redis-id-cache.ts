// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const redis: any = require('./redisClient');
const consola: any = require('consola');

const logger: any = consola.withTag('Redis-ID-Cache');
const { deleteKeysByPattern }: any = require('./redisUtils');
const { currentIndexes, getByParsedId, mappingsReady }: any = require('./id-mappings');

interface IdMapping {
  tmdb_id: string | null;
  tvdb_id: string | null;
  imdb_id: string | null;
  tvmaze_id: string | null;
  updated_at: string;
  basis?: string | null;
  lost?: string[];
  retry_at?: number;
}

interface KeyInfo {
  canonicalKey: string;
  pointerKeys: string[];
}

interface CacheStats {
  total_mappings: number;
  total_pointers: number;
  total_keys: number;
  ttl_seconds: number;
}

const LOST_ID_RETRY_MS = 60 * 60 * 1000;

class RedisIdCache {
  redis: any;
  dataPrefix: string;
  ptrPrefix: string;
  ttl: number;

  constructor() {
    this.redis = redis;
    this.dataPrefix = 'id_map:data:';
    this.ptrPrefix = 'id_map:ptr:';
    this.ttl = 90 * 24 * 60 * 60;
  }

  /**
   * Every pointer carries the content type, because the row it points at is
   * type-scoped. An untyped pointer lets a series mapping answer a movie lookup
   * and hand back a TMDB tv id, which the movie namespace then reads as a
   * different title entirely.
   */
  _pointerKeys(contentType: string, tvdbId: string | null, imdbId: string | null, tvmazeId: string | null): string[] {
    const keys: string[] = [];
    if (imdbId) keys.push(`${this.ptrPrefix}imdb:${contentType}:${imdbId}`);
    if (tvdbId) keys.push(`${this.ptrPrefix}tvdb:${contentType}:${tvdbId}`);
    if (tvmazeId) keys.push(`${this.ptrPrefix}tvmaze:${contentType}:${tvmazeId}`);
    return keys;
  }

  /** Untyped shapes written before the above; no longer read, only cleaned up. */
  _legacyPointerKeys(imdbId: string | null, tvmazeId: string | null): string[] {
    const keys: string[] = [];
    if (imdbId) keys.push(`${this.ptrPrefix}imdb:${imdbId}`);
    if (tvmazeId) keys.push(`${this.ptrPrefix}tvmaze:${tvmazeId}`);
    return keys;
  }

  _getKeys(contentType: string, tmdbId: string | null, tvdbId: string | null, imdbId: string | null, tvmazeId: string | null): KeyInfo | null {
    if (!tmdbId) {
      return null;
    }

    return {
      canonicalKey: `${this.dataPrefix}${contentType}:${tmdbId}`,
      pointerKeys: this._pointerKeys(contentType, tvdbId, imdbId, tvmazeId),
    };
  }

  /** What the loaded mappings say about each id of an entry; null while they are not loaded. */
  _basis(contentType: string, mapping: IdMapping): string | null {
    if (!mappingsReady()) return null;
    const rows = ['imdb', 'tmdb', 'tvdb', 'tvmaze']
      .filter((idType) => mapping[`${idType}_id`] && (idType !== 'tvmaze' || contentType === 'series'))
      .map((idType) => {
        const id = mapping[`${idType}_id`];
        const row = getByParsedId({ idType, base: idType === 'imdb' ? id : `${idType}:${id}` }, contentType);
        return row ? [row.imdbId, row.tmdbId, row.tvdbId, row.tvmazeId].join('|') : '';
      });
    return [...new Set(rows)].join(';');
  }

  async _readCurrent(contentType: string, dataKey: string): Promise<IdMapping | null> {
    const data = await this.redis.get(dataKey);
    if (!data) return null;
    const mapping: IdMapping = JSON.parse(data);
    const basis = this._basis(contentType, mapping);
    if (basis === null || mapping.basis === basis) return mapping;
    logger.debug(`[Redis ID Cache] STALE: the mappings changed since ${dataKey} was saved`);
    return null;
  }

  async getCachedIdMapping(contentType: string, tmdbId: string | null = null, tvdbId: string | null = null, imdbId: string | null = null, tvmazeId: string | null = null): Promise<IdMapping | null> {
    if (!this.redis) return null;

    try {
      if (tmdbId) return await this._readCurrent(contentType, `${this.dataPrefix}${contentType}:${tmdbId}`);

      const pointerKeys = this._pointerKeys(contentType, tvdbId, imdbId, tvmazeId);
      if (pointerKeys.length === 0) return null;

      const targets: any[] = await this.redis.mget(...pointerKeys);
      for (const dataKey of new Set(targets.filter(Boolean))) {
        const mapping = await this._readCurrent(contentType, dataKey);
        if (!mapping) continue;
        const { pointerKeys: held } = this._getKeys(contentType, mapping.tmdb_id, mapping.tvdb_id, mapping.imdb_id, mapping.tvmaze_id);
        if (pointerKeys.some((key) => held.includes(key))) return mapping;
      }
    } catch (error: any) {
      logger.error(`[Redis ID Cache] Error during lookup:`, error.message);
    }
    return null;
  }

  async saveIdMapping(contentType: string, tmdbId: string | null = null, tvdbId: string | null = null, imdbId: string | null = null, tvmazeId: string | null = null, resolvedFrom?: unknown, lookedForAll = false): Promise<void> {
    if (!this.redis) return;

    if (!tmdbId) {
      logger.debug(`[Redis ID Cache] Cannot save mapping: a TMDB ID is required as the canonical anchor.`);
      return;
    }

    const keyInfo = this._getKeys(contentType, tmdbId, tvdbId, imdbId, tvmazeId);
    if (!keyInfo) return;

    const { canonicalKey, pointerKeys } = keyInfo;

    const mapping: IdMapping = {
      tmdb_id: tmdbId,
      tvdb_id: tvdbId,
      imdb_id: imdbId,
      tvmaze_id: tvmazeId,
      updated_at: new Date().toISOString()
    };
    mapping.basis = resolvedFrom === currentIndexes() ? this._basis(contentType, mapping) : null;

    try {
      const missing = ['imdb_id', 'tvdb_id'].filter((field) => !mapping[field]);
      if (missing.length > 0) {
        // An outage and a title without ids look alike, so an id the entry once had stays wanted until one is found.
        const held = JSON.parse((await this.redis.get(canonicalKey)) || '{}');
        const lost = missing.filter((field) => held[field] || held.lost?.includes(field));
        if (lost.length > 0) {
          mapping.lost = lost;
          mapping.retry_at = lookedForAll ? Date.now() + LOST_ID_RETRY_MS : 0;
        }
      }
      const transaction = this.redis.multi();
      transaction.setex(canonicalKey, this.ttl, JSON.stringify(mapping));
      for (const ptrKey of pointerKeys) {
        transaction.setex(ptrKey, this.ttl, canonicalKey);
      }
      await transaction.exec();

      logger.debug(`[Redis ID Cache] SAVED mapping with canonical key: ${canonicalKey}`);
    } catch (error: any) {
      logger.error(`[Redis ID Cache] Error saving mapping transaction:`, error.message);
    }
  }

  async forgetIdMapping(contentType: string, mapping: IdMapping): Promise<void> {
    if (!this.redis) return;
    const keyInfo = this._getKeys(contentType, mapping.tmdb_id, mapping.tvdb_id as any, mapping.imdb_id, mapping.tvmaze_id as any);
    if (!keyInfo) return;
    try {
      const pointerKeys = [...keyInfo.pointerKeys, ...this._legacyPointerKeys(mapping.imdb_id, mapping.tvmaze_id as any)];
      const targets = pointerKeys.length ? await this.redis.mget(...pointerKeys) : [];
      const ours = pointerKeys.filter((_, index) => targets[index] === keyInfo.canonicalKey);
      await this.redis.del(keyInfo.canonicalKey, ...ours);
      logger.info(`[Redis ID Cache] Dropped ${keyInfo.canonicalKey}: TMDB no longer has it`);
    } catch (error: any) {
      logger.error(`[Redis ID Cache] Error dropping ${keyInfo.canonicalKey}:`, error.message);
    }
  }

  async _scanKeys(pattern: string): Promise<string[]> {
    const foundKeys: string[] = [];
    let cursor = '0';
    do {
      const [newCursor, keys] = await this.redis.scan(cursor, 'MATCH', pattern, 'COUNT', '1000');
      cursor = newCursor;
      foundKeys.push(...keys);
    } while (cursor !== '0');
    return foundKeys;
  }

  async getCacheStats(): Promise<CacheStats | null> {
    if (!this.redis) return null;

    try {
      const [dataKeys, ptrKeys] = await Promise.all([
        this._scanKeys(`${this.dataPrefix}*`),
        this._scanKeys(`${this.ptrPrefix}*`)
      ]);

      return {
        total_mappings: dataKeys.length,
        total_pointers: ptrKeys.length,
        total_keys: dataKeys.length + ptrKeys.length,
        ttl_seconds: this.ttl
      };
    } catch (error: any) {
      logger.error(`[Redis ID Cache] Error getting cache stats:`, error.message);
      return null;
    }
  }

  async clearAllCache(): Promise<number> {
    if (!this.redis) return 0;

    try {
      logger.warn(`[Redis ID Cache] Starting cache clearing process...`);
      const { deleteKeysByPattern } = require('./redisUtils');
      const deleted = await deleteKeysByPattern('id_map:*');

      logger.success(`[Redis ID Cache] Cleared ${deleted} keys.`);
      return deleted;
    } catch (error: any) {
      logger.error(`[Redis ID Cache] Error clearing cache:`, error.message);
      return 0;
    }
  }
}

const instance = new RedisIdCache();
export { instance as default };
module.exports = instance;
