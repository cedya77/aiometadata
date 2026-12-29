// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Film, Loader2 } from 'lucide-react';
import { useCatalogPeek } from '@/components/sections/CollectionPreview';
import type { CatalogConfig } from '@/contexts/ConfigContext';
import { getSourceBadgeLabel } from '@/lib/sourceBadges';
import { cn } from '@/lib/utils';
import { GUTTER, Ideas, StageHeading, type Idea } from './Studio';

const TAG = 'rounded-full border px-2.5 py-0.5 text-[13px] text-muted-foreground';
const POSTERS = 12;

/** The names of what a catalog is filtered by, as its form keeps them. */
function filtersOf(catalog: CatalogConfig): string[] {
  const form = catalog.metadata?.discover?.formState ?? {};
  const names = Object.entries(form).flatMap(([field, value]) => (Array.isArray(value) && !/^(without|exclude)/i.test(field) ? value.map((one) => one?.label) : []));
  return [...new Set(names.filter((name): name is string => typeof name === 'string' && !!name))].slice(0, 4);
}

export function FiltersStage({ busy, created, warnings, ideas, onIdea, userUUID }: {
  busy: boolean;
  created: CatalogConfig[];
  warnings: string[];
  ideas: Idea[];
  onIdea: (index: number) => void;
  userUUID: string | null;
}) {
  if (busy) {
    return (
      <div role="status" className={cn('flex items-center gap-3 pt-8', GUTTER)}>
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <StageHeading title="Setting the filters" />
      </div>
    );
  }
  if (!created.length) return <div className={cn('pb-12 pt-8', GUTTER)}><Ideas ideas={ideas} onPick={onIdea} /></div>;
  return (
    <div className={cn('pb-12 pt-8', GUTTER)}>
      <div role="status"><StageHeading title={created.length === 1 ? 'Catalog created' : `${created.length} catalogs created`} detail="Save your configuration to see them in your apps." /></div>
      {warnings.length > 0 && <div className="mt-3 text-sm text-muted-foreground">{warnings.map((warning) => <p key={warning}>{warning}</p>)}</div>}
      <div className="mt-5">{created.map((catalog) => <Created key={catalog.id} catalog={catalog} userUUID={userUUID} />)}</div>
    </div>
  );
}

function Created({ catalog, userUUID }: { catalog: CatalogConfig; userUUID: string | null }) {
  const titles = useCatalogPeek({ catalogId: catalog.id, type: catalog.type, name: catalog.name }, userUUID, POSTERS);
  return (
    <section className="border-t py-5">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 className="mr-1 min-w-0 break-words text-lg font-semibold">{catalog.name}</h3>
        <span className={TAG}>{getSourceBadgeLabel(catalog.source)}</span>
        {filtersOf(catalog).map((name) => <span key={name} className={TAG}>{name}</span>)}
      </div>
      <ul className="flex gap-3 overflow-x-auto [scrollbar-width:none]">
        {Array.from({ length: titles.length || POSTERS }, (_, index) => titles[index]).map((title, index) => (
          <li key={title?.id ?? index} className="grid aspect-[2/3] w-28 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted sm:w-32">
            {title && (title.poster ? <img src={title.poster} alt={title.name ?? ''} loading="lazy" className="h-full w-full object-cover" /> : <Film className="h-6 w-6 text-muted-foreground" aria-hidden="true" />)}
          </li>
        ))}
      </ul>
    </section>
  );
}
