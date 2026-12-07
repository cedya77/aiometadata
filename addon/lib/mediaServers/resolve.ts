// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import { Resolutions } from '../jellyfin/resolutions';
import type { EpisodeNumbering } from '../jellyfin/resume';
import type { ExternalIds, ServerItem } from './types';

const logger = consola.withTag('MediaServer');

export interface ResolvedPlay {
  type: 'movie' | 'series';
  videoId: string;
  metaId: string;
}

interface EpisodePlace {
  ids: ExternalIds;
  season: number;
  episode: number;
  numbering: EpisodeNumbering;
}

const resolutionTtl = (): number => envInt('JELLYFIN_ID_RESOLUTION_DAYS', 30, 1) * 24 * 60 * 60;

async function viaTvdb(episodeId: number, config: any): Promise<EpisodePlace | null> {
  const { getEpisodeNumbering } = require('../tvdb');
  const found = await getEpisodeNumbering(String(episodeId), config).catch(() => null);
  return found ? { ids: { tvdb: found.seriesId }, season: found.season, episode: found.episode, numbering: 'tvdb' } : null;
}

async function viaTmdbFind(externalId: string, source: 'imdb_id' | 'tvdb_id', config: any): Promise<EpisodePlace | null> {
  const { cacheWrapGlobal } = require('../getCache');
  const { find } = require('../getTmdb');
  const hit = await cacheWrapGlobal(`media-server-episode:${source}:${externalId}`, async () => {
    const found = await find({ id: externalId, external_source: source }, config);
    const episode = found?.tv_episode_results?.[0];
    const show = Number(episode?.show_id);
    const season = Number(episode?.season_number);
    const number = Number(episode?.episode_number);
    return show > 0 && Number.isInteger(season) && season >= 0 && number > 0 ? { show, season, episode: number } : null;
  }, resolutionTtl()).catch(() => null);
  return hit ? { ids: { tmdb: hit.show }, season: hit.season, episode: hit.episode, numbering: 'tmdb' } : null;
}

/**
 * Which show, season and episode an episode is, in the numbering of the source that answered.
 * The episode's own id decides; the numbers a server shows follow its library's ordering.
 */
async function placeOf(item: ServerItem, config: any): Promise<EpisodePlace | null> {
  if (item.show && item.season !== null && item.episode !== null) {
    return { ids: item.show.ids, season: item.season, episode: item.episode, numbering: item.show.numbering };
  }
  if (item.ids.tvdb) {
    const found = await viaTvdb(item.ids.tvdb, config);
    if (found) return found;
  }
  if (item.ids.imdb) {
    const found = await viaTmdbFind(item.ids.imdb, 'imdb_id', config);
    if (found) return found;
  }
  if (item.ids.tvdb) return viaTmdbFind(String(item.ids.tvdb), 'tvdb_id', config);
  return null;
}

async function film(ids: ExternalIds, config: any): Promise<string | null> {
  if (ids.imdb) return ids.imdb;
  const resolutions = new Resolutions();
  if (ids.tmdb) return resolutions.movie(ids.tmdb, config);
  if (!ids.tvdb) return null;
  const { resolveAllIds } = require('../id-resolver');
  const all = await resolveAllIds(`tvdb:${ids.tvdb}`, 'movie', config, {}, ['imdb', 'tmdb']).catch(() => null);
  if (all?.imdbId) return String(all.imdbId);
  return all?.tmdbId ? resolutions.movie(all.tmdbId, config) : null;
}

/** The id this server keeps the item under, reached the way tracker plays are. */
export async function resolveItem(item: ServerItem, config: any): Promise<ResolvedPlay | null> {
  if (item.type === 'movie') {
    const id = await film(item.ids, config);
    return id ? { type: 'movie', videoId: id, metaId: id } : null;
  }

  const place = await placeOf(item, config);
  if (!place) return null;
  if (item.season !== null && item.episode !== null && (item.season !== place.season || item.episode !== place.episode)) {
    logger.debug(`${item.showTitle ?? 'Episode'} S${item.season}E${item.episode} is S${place.season}E${place.episode} by its ${place.numbering.toUpperCase()} id; the id wins`);
  }

  const resolutions = new Resolutions();
  await resolutions.preload([[place.ids, place.season, place.episode, place.numbering]], []);
  const resolved = await resolutions.episode(place.ids, place.season, place.episode, config, place.numbering);
  await resolutions.save();
  return resolved ? { type: 'series', videoId: resolved.videoId, metaId: resolved.metaId } : null;
}
