// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { CatalogConfig } from '@/contexts/config';

export function reconcileMergedReferences(catalogs: CatalogConfig[]): CatalogConfig[] {
  const liveIdSet = new Set(catalogs.map(c => `${c.id}-${c.type}`));

  // 1) For each merged catalog, prune dead source refs and decide if it survives.
  type MergedSurvivor = { id: string; sources: NonNullable<NonNullable<CatalogConfig['metadata']>['mergedSources']> };
  const mergedSurvivors = new Map<string, MergedSurvivor>();
  const droppedMergedSources = new Map<string, NonNullable<NonNullable<CatalogConfig['metadata']>['mergedSources']>>();

  let next: CatalogConfig[] = catalogs.map(c => {
    if (c.source !== 'merged') return c;
    const sources = c.metadata?.mergedSources || [];
    const filtered = sources.filter(s => liveIdSet.has(`${s.catalogId}-${s.catalogType}`));
    if (filtered.length >= 2) {
      mergedSurvivors.set(c.id, { id: c.id, sources: filtered });
      return filtered.length === sources.length
        ? c
        : { ...c, metadata: { ...c.metadata, mergedSources: filtered } };
    }
    // Doesn't survive; remember sources so we can restore them in step 3.
    droppedMergedSources.set(c.id, filtered);
    return c;
  });

  // 2) Drop merged catalogs that didn't survive.
  next = next.filter(c => c.source !== 'merged' || mergedSurvivors.has(c.id));

  // 3) Restore originalEnabled/originalShowInHome on sources of dropped merges,
  //    and clear stale mergedInto flags whose target is gone.
  next = next.map(c => {
    if (!c.mergedInto) return c;
    if (mergedSurvivors.has(c.mergedInto)) return c;

    const dropped = droppedMergedSources.get(c.mergedInto);
    const original = dropped?.find(s => s.catalogId === c.id && s.catalogType === c.type);
    const { mergedInto, ...rest } = c;
    if (original) {
      return {
        ...rest,
        enabled: original.originalEnabled,
        showInHome: original.originalShowInHome,
      };
    }
    return rest;
  });

  return next;
}

/** The merged catalog that would be left with fewer than two sources, and so be split up again, without this one. */
export function mergeLeftShort(catalogs: CatalogConfig[], catalog: CatalogConfig): string | null {
  const targetKey = `${catalog.id}-${catalog.type}`;
  for (const c of catalogs) {
    if (c.source !== 'merged') continue;
    const sources = c.metadata?.mergedSources || [];
    const remaining = sources.filter(s => `${s.catalogId}-${s.catalogType}` !== targetKey);
    if (remaining.length < sources.length && remaining.length < 2) return c.name || c.id;
  }
  return null;
}

/** The catalogs without one of them, with every merge it was part of put right. */
export function withoutCatalog(catalogs: CatalogConfig[], catalog: Pick<CatalogConfig, 'id' | 'type'>): CatalogConfig[] {
  const targetKey = `${catalog.id}-${catalog.type}`;
  let next = catalogs.map(c => {
    if (c.source !== 'merged') return c;
    const sources = c.metadata?.mergedSources || [];
    const filtered = sources.filter(s => `${s.catalogId}-${s.catalogType}` !== targetKey);
    if (filtered.length === sources.length) return c;
    return { ...c, metadata: { ...c.metadata, mergedSources: filtered } };
  });

  const orphans = next.filter(c => c.source === 'merged' && (c.metadata?.mergedSources?.length || 0) < 2);
  for (const merged of orphans) {
    const sources = merged.metadata?.mergedSources || [];
    next = next
      .filter(c => !(c.id === merged.id && c.type === merged.type))
      .map(c => {
        const src = sources.find(s => s.catalogId === c.id && s.catalogType === c.type);
        if (!src) return c;
        const { mergedInto, ...rest } = c;
        return { ...rest, enabled: src.originalEnabled, showInHome: src.originalShowInHome };
      });
  }

  const liveMergedIds = new Set(next.filter(c => c.source === 'merged').map(c => c.id));
  next = next.map(c => {
    if (!c.mergedInto || liveMergedIds.has(c.mergedInto)) return c;
    const { mergedInto, ...rest } = c;
    return rest;
  });
  return reconcileMergedReferences(next.filter(c => !(c.id === catalog.id && c.type === catalog.type)));
}
