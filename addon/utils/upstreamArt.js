// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

function upstreamArtModeOf(metadata) {
  if (metadata?.useUpstreamArt === true) return 'all';
  return metadata?.upstreamArtMode === 'posters' ? 'posters' : 'default';
}

function applyUpstreamArt(meta, item, mode) {
  if (mode !== 'all' && mode !== 'posters') return meta;
  if (mode === 'posters') {
    if (item?.posterShape === 'landscape' || typeof item?.poster !== 'string' || !item.poster.trim()) return meta;
    return { ...meta, poster: item.poster, _hasUpstreamPoster: true };
  }
  const art = {};
  for (const field of ['poster', 'background', 'logo', 'landscapePoster']) {
    if (typeof item?.[field] === 'string' && item[field]) art[field] = item[field];
  }
  if (!art.landscapePoster) {
    const landscape = item?.posterShape === 'landscape' ? art.poster : art.background;
    if (landscape) art.landscapePoster = landscape;
  }
  return Object.keys(art).length ? { ...meta, ...art } : meta;
}

module.exports = { upstreamArtModeOf, applyUpstreamArt };
