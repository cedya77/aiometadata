// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractCanonicalIdFromDynamicUpNextId } from './metaIds.ts';

test('recovers canonical ids from Trakt unwatched row ids', () => {
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'unwatched_tt0052451'), 'tt0052451');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'unwatched_tmdb:12345'), 'tmdb:12345');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'unwatched_tvdb:67890'), 'tvdb:67890');
});

test('rejects malformed or non-series unwatched ids', () => {
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'unwatched_not-an-id'), null);
  assert.equal(extractCanonicalIdFromDynamicUpNextId('movie', 'unwatched_tt0052451'), null);
});

test('keeps existing up-next id fallback behavior', () => {
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'upnext_tt0903747_S03E07'), 'tt0903747');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'mdblist_upnext_tt123_S01E02'), 'tt123');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'simkl_upnext_tmdb:42_trakt123'), 'tmdb:42');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'pmdb_resume_tvdb:7_unknown'), 'tvdb:7');
  assert.equal(extractCanonicalIdFromDynamicUpNextId('series', 'upnext_tt0903747'), null);
  assert.equal(extractCanonicalIdFromDynamicUpNextId('movie', 'upnext_tt0903747_S03E07'), null);
});
