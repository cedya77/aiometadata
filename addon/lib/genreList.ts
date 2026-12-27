// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

/** Keep only genre entries that can become a string option in a manifest. */
export function cleanGenreList(genres: any): Array<{ id?: number; name: string }> {
  if (!Array.isArray(genres)) return [];
  return genres.filter((genre: any) =>
    genre && typeof genre === 'object' && typeof genre.name === 'string' && genre.name.trim().length > 0
  );
}

/** Sorted genre names without null, undefined or blank entries. */
export function genreNames(genres: any): string[] {
  return cleanGenreList(genres).map((genre) => genre.name).sort();
}

/**
 * A localized genre response can be empty or contain only unusable entries.
 * Fall back to the English list so a non-English manifest still offers genres.
 */
export function shouldFallbackToEnglish(genres: any, language: string): boolean {
  if (String(language || '').split('-')[0].toLowerCase() === 'en') return false;
  return cleanGenreList(genres).length === 0;
}
