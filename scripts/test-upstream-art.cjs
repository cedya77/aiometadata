// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { applyUpstreamArt, upstreamArtModeOf } = require('../addon/utils/upstreamArt');

const aiom = Object.freeze({
  name: 'AIOM title',
  description: 'AIOM description',
  poster: 'https://art.example/standard-poster',
  background: 'https://art.example/background',
  landscapePoster: 'https://art.example/landscape',
  logo: 'https://art.example/logo',
});

const source = Object.freeze({
  name: 'Source title',
  poster: 'https://source.example/numbered-poster',
  background: 'https://source.example/background',
  landscapePoster: 'https://source.example/landscape',
  logo: 'https://source.example/logo',
});

test('legacy saved artwork switches still resolve to their existing modes', () => {
  assert.equal(upstreamArtModeOf(), 'default');
  assert.equal(upstreamArtModeOf({ useUpstreamArt: false }), 'default');
  assert.equal(upstreamArtModeOf({ useUpstreamArt: true }), 'all');
  assert.equal(upstreamArtModeOf({ upstreamArtMode: 'posters' }), 'posters');
});

test('AIOMetadata defaults retain its artwork and non-art metadata', () => {
  assert.strictEqual(applyUpstreamArt(aiom, source, 'default'), aiom);
});

test('Posters only keeps the imported poster and preserves all other AIOM fields', () => {
  assert.deepEqual(applyUpstreamArt(aiom, source, 'posters'), {
    ...aiom,
    poster: source.poster,
    _hasUpstreamPoster: true,
  });
});

test('Posters only leaves missing, blank, or landscape covers on the AIOM path', () => {
  for (const item of [{}, { poster: ' ' }, { ...source, posterShape: 'landscape' }]) {
    assert.strictEqual(applyUpstreamArt(aiom, item, 'posters'), aiom);
  }
});

test('All addon artwork continues to copy artwork and leave non-art metadata alone', () => {
  const { name, ...art } = source;
  assert.notEqual(name, aiom.name);
  assert.deepEqual(applyUpstreamArt(aiom, source, 'all'), { ...aiom, ...art });
  assert.equal(applyUpstreamArt(aiom, { background: source.background }, 'all').landscapePoster, source.background);
});
