// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { artTag, isWideTag, wideTag } from './imageTags';
import { rememberListedTag } from './items';

interface RowArt {
  episode: (item: any) => string | undefined;
  film: (item: any) => string | undefined;
  portrait?: boolean;
}

/** The kinds of art Continue Watching and Next Up can be shown with, each read off the tags an item already carries. */
const ROW_ART: Record<string, RowArt> = {
  thumbnail: { episode: (item) => item.ImageTags?.Primary, film: () => undefined },
  landscape: { episode: (item) => item.ParentThumbImageTag, film: (item) => item.ImageTags?.Thumb },
  background: { episode: (item) => item.ParentBackdropImageTags?.[0], film: (item) => item.BackdropImageTags?.[0] },
  poster: { episode: (item) => item.SeriesPrimaryImageTag, film: (item) => item.ImageTags?.Primary, portrait: true },
};

/**
 * The row with every item's picture replaced by the kind of art the
 * configuration picks. Apps take a card's picture from the item's own primary
 * or thumb, or from its show's thumb, so all three name it. An item without that
 * kind of art is left as it is, and the items passed in are never changed.
 */
export async function withRowArt(items: any[], config: any, scope: string): Promise<any[]> {
  const kind = config?.jellyfinContinueWatchingArt;
  const art = typeof kind === 'string' && Object.hasOwn(ROW_ART, kind) ? ROW_ART[kind] : undefined;
  if (!art) return items;

  const shown: any[] = [];
  for (const item of items) {
    const episode = item.Type === 'Episode';
    const found = episode ? art.episode(item) : art.film(item);
    if (!found || (art.portrait && isWideTag(found))) {
      shown.push(item);
      continue;
    }
    const tag = artTag(found);
    await rememberListedTag(scope, String(item.Id), tag);
    if (episode && item.SeriesId) await rememberListedTag(scope, String(item.SeriesId), tag);
    shown.push({
      ...item,
      // A film's primary is shaped as a poster unless its tag says it is wide.
      ImageTags: { ...item.ImageTags, Primary: episode || art.portrait ? tag : wideTag(tag), Thumb: tag },
      PrimaryImageAspectRatio: art.portrait ? 2 / 3 : 16 / 9,
      ...(episode && item.SeriesId ? { ParentThumbItemId: item.SeriesId, ParentThumbImageTag: tag, SeriesThumbImageTag: tag } : {}),
    });
  }
  return shown;
}
