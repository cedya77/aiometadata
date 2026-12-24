// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const JSON_STRING = '"(?:[^"\\\\]|\\\\.)*"';
const JSON_FIELD = `\\s*${JSON_STRING}\\s*:\\s*(?:${JSON_STRING}|[\\w.+-]+)\\s*`;
const FLAT_OBJECT = new RegExp(`\\{${JSON_FIELD}(?:,${JSON_FIELD})*\\}`, 'g');

export function salvageEntries(text: string): any[] {
  return (text.match(FLAT_OBJECT) || []).flatMap(entry => {
    try {
      return [JSON.parse(entry)];
    } catch {
      return [];
    }
  });
}
