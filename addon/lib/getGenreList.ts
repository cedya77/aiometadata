// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
require('dotenv').config();
const moviedb: any = require("./getTmdb");
const { getAllGenres }: any = require('./tvdb');
const { cacheWrapGlobal }: any = require('./getCache');
const { cleanGenreList, shouldFallbackToEnglish } = require('./genreList');

async function fetchTmdbGenres(type: string, language: string, config: any): Promise<any> {
  const res = type === "movie"
    ? await moviedb.genreMovieList({ language }, config)
    : await moviedb.genreTvList({ language }, config);
  return res?.genres;
}

async function getGenreList(catalogType: string, language: string, type: string, config: any): Promise<Array<{ id: number; name: string }>> {
  const cacheKey = `genre:${catalogType}:${language}:${type}`;

  return cacheWrapGlobal(cacheKey, async () => {
    try {
      if (catalogType === 'tmdb') {
        const localized = await fetchTmdbGenres(type, language, config);
        if (shouldFallbackToEnglish(localized, language)) {
          const english = await fetchTmdbGenres(type, 'en-US', config);
          return cleanGenreList(english);
        }
        return cleanGenreList(localized);
      } else if (catalogType === 'tvdb') {
        const genres = await getAllGenres(config);
        return cleanGenreList(genres);
      }
    } catch (error: any) {
      console.error(`Error fetching ${type} genres from ${catalogType}:`, error.message);
      return [];
    }
  }, 30 * 24 * 60 * 60, { upstream: true });
}

export { getGenreList };
module.exports = { getGenreList };
