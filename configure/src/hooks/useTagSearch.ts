// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useState } from 'react';
import type { TagDef } from '@/contexts/config';

const SEARCH_ABOVE = 10;

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function useTagSearch(tags: TagDef[], open: boolean) {
  const [query, setQuery] = useState('');
  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const searchable = tags.length > SEARCH_ABOVE;
  const needle = searchable ? fold(query.trim()) : '';
  const matches = needle ? tags.filter(t => fold(t.name).includes(needle)) : tags;
  return { query, setQuery, searchable, matches };
}
