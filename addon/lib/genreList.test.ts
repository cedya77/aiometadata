// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanGenreList, genreNames, shouldFallbackToEnglish } from './genreList.ts';

test('drops malformed entries from a localized genre response', () => {
  assert.deepEqual(
    cleanGenreList([
      { id: 28, name: null },
      { id: 12, name: 'Adventure' },
      { id: 16, name: '  ' },
      null,
      { id: 35, name: 'Comedy' },
    ]),
    [{ id: 12, name: 'Adventure' }, { id: 35, name: 'Comedy' }],
  );
});

test('never turns missing genre names into null manifest options', () => {
  const names = genreNames([{ id: 28, name: null }]);
  assert.deepEqual(names, []);
  assert.deepEqual(['None', ...names], ['None']);
});

test('requests the English fallback when a non-English list has no usable genres', () => {
  assert.equal(shouldFallbackToEnglish([{ id: 28, name: null }], 'hr-HR'), true);
  assert.equal(shouldFallbackToEnglish([], 'hr-HR'), true);
  assert.equal(shouldFallbackToEnglish([{ id: 28, name: 'Akcija' }], 'hr-HR'), false);
  assert.equal(shouldFallbackToEnglish([], 'en-US'), false);
});
