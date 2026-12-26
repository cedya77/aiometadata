// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE

/** The id of a duplicate that still says which list it shows. */
export function copyIdOf(catalogId: string, suffix: string): string {
  return `${originalIdOf(catalogId)}.copy.${suffix}`;
}

/** The id a duplicate was made from; any other id as it is. */
export function originalIdOf(catalogId: string): string {
  return catalogId.replace(/(\.copy\.[a-z0-9]+)+$/, '');
}
