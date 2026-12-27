// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCalendarVideoIds } from './metaIds.ts';

test('keeps IMDb tt ids in calendar requests', () => {
  assert.deepEqual(
    extractCalendarVideoIds('calendarVideosIds=tt13918446,tt0903747'),
    ['tt13918446', 'tt0903747'],
  );
});

test('keeps supported prefixed ids and removes duplicates in order', () => {
  assert.deepEqual(
    extractCalendarVideoIds(
      'tmdb:123,anilist:1,kitsu:2,mal:3,anidb:4,tvdb:5,tvmaze:6,tt13918446,tt13918446,tmdb:123,unsupported:7',
    ),
    ['tmdb:123', 'anilist:1', 'kitsu:2', 'mal:3', 'anidb:4', 'tvdb:5', 'tvmaze:6', 'tt13918446'],
  );
});

test('decodes encoded calendarVideosIds values', () => {
  assert.deepEqual(
    extractCalendarVideoIds('calendarVideosIds=tmdb%3A123%2Ctt13918446%2Ctvdb%3A456'),
    ['tmdb:123', 'tt13918446', 'tvdb:456'],
  );
});
