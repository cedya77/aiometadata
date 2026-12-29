// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useCallback, useRef, useState } from 'react';
import { Cpu, Database } from 'lucide-react';
import { toast } from "sonner";
import { useConfig, type CatalogConfig } from '@/contexts/ConfigContext';
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Provider } from '@/components/handpicked/api';
import { FiltersStage } from '@/components/handpicked/FiltersStage';
import { HandpickedAction, HandpickedRail } from '@/components/handpicked/HandpickedRail';
import { HandpickedStage } from '@/components/handpicked/HandpickedStage';
import { Choices, MainButton, Note, OptionGroup, Problem, RequestBox, Studio } from '@/components/handpicked/Studio';
import { useHandpicked } from '@/components/handpicked/useHandpicked';
import { GEMINI_MODELS, resolveCatalogModel } from '@/data/ai-models';
import { useOpenRouterModels } from '@/hooks/useOpenRouterModels';

interface AICatalogDialogProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens this handpicked list instead of the builder. */
  listId?: string;
}

type BuilderMode = 'handpicked' | 'filters';

const MODES: ReadonlyArray<readonly [BuilderMode, string]> = [['handpicked', 'Handpicked'], ['filters', 'Filters']];
const FULL_PAGE = 'left-0 top-0 block h-dvh max-h-none w-full max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none border-0 bg-background p-0 data-[state=closed]:zoom-out-100 data-[state=open]:zoom-in-100 sm:max-h-none sm:w-full sm:p-0 [&>button]:hidden';

type AICatalogGenerationMode = 'auto' | 'tmdb' | 'anilist' | 'mal' | 'tvdb' | 'simkl';

const GENERATION_MODE_OPTIONS: Array<{ value: AICatalogGenerationMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'tmdb', label: 'TMDB' },
  { value: 'anilist', label: 'AniList' },
  { value: 'mal', label: 'MAL' },
  { value: 'tvdb', label: 'TVDB' },
  { value: 'simkl', label: 'Simkl' },
];

const EXAMPLE_PROMPTS: Record<AICatalogGenerationMode, string[]> = {
  auto: [
    "Top Pixar movies sorted by rating",
    "Trending horror movies from 2020 onwards",
    "Currently airing anime from MAPPA",
    "Popular Korean dramas on Netflix",
    "Best sci-fi series of the 90s",
    "Give me horror, comedy, and thriller catalogs",
    "Top rated anime movies on MAL",
    "A24 movies sorted by popularity",
  ],
  tmdb: [
    "Top Pixar movies sorted by rating",
    "Trending horror movies from 2020 onwards",
    "Popular Korean dramas on Netflix",
    "Best sci-fi series of the 90s",
    "A24 movies sorted by popularity",
    "Netflix true crime documentaries",
  ],
  anilist: [
    "Currently airing anime from MAPPA",
    "Feel-good anime movies without fanservice",
    "Best action anime from the 2010s",
    "High rated Kyoto Animation series",
  ],
  mal: [
    "Top rated anime movies on MAL",
    "Popular finished anime from the 2000s",
    "Best fantasy anime sorted by score",
    "Upcoming anime movies",
  ],
  tvdb: [
    "Continuing HBO drama series",
    "British mystery shows from 2020",
    "TV-MA horror series",
    "Netflix documentary series",
  ],
  simkl: [
    "Popular anime this month",
    "Top rated sci-fi shows from the 2010s",
    "Trending Korean dramas",
    "Best action movies this year",
  ],
};

export function AICatalogDialog({ isOpen, onClose, listId }: AICatalogDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={FULL_PAGE}>
        <Builder listId={listId} />
      </DialogContent>
    </Dialog>
  );
}

/** Mounted while the dialog is open, so every opening starts clean. */
function Builder({ listId }: { listId?: string }) {
  const { config, setConfig, auth, aiCatalogMaxPerRequest, jikanEnabled, aiCustomEndpoint } = useConfig();
  // A picked list is held with a saved configuration, so without one only filters work.
  const [mode, setMode] = useState<BuilderMode>(listId || auth.userUUID ? 'handpicked' : 'filters');
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  const hasBothProviders = !!(config.apiKeys?.openrouter && config.apiKeys?.gemini);
  const defaultProvider: Provider = config.apiKeys?.openrouter ? 'openrouter' : 'gemini';
  const usualModel = (from: Provider) => resolveCatalogModel(config, from, !!aiCustomEndpoint);
  const [ai, setAi] = useState(() => ({ provider: defaultProvider, model: usualModel(defaultProvider) }));
  const { provider, model } = ai;
  const { models: openRouterModels, loading: openRouterModelsLoading } = useOpenRouterModels(config.apiKeys?.openrouter, aiCustomEndpoint);
  const usual = useRef(ai);
  const onModel = useCallback((from?: Provider, name?: string) => setAi(from && name ? { provider: from, model: name } : usual.current), []);
  const chooseModel = (next: { provider: Provider; model: string }) => {
    usual.current = next;
    setAi(next);
  };
  const handleModelChange = (value: string) => {
    chooseModel({ provider, model: value });
    setConfig((prev) => ({
      ...prev,
      ai_catalog: { ...prev.ai_catalog, [provider === 'openrouter' ? 'openrouter_model' : 'gemini_model']: value },
    }));
  };

  const lists = useHandpicked({ active: mode === 'handpicked', listId, provider, model, onModel });

  const [query, setQuery] = useState('');
  const [generationMode, setGenerationMode] = useState<AICatalogGenerationMode>('auto');
  const [firstExample, setFirstExample] = useState(() => Math.floor(Math.random() * EXAMPLE_PROMPTS.auto.length));
  const [open, setOpen] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CatalogConfig[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);

  const handleCreate = async () => {
    if (!query.trim() || busy) return;
    setBusy(true);
    setError(null);
    setCreated([]);
    setWarnings([]);
    try {
      const response = await fetch('/api/ai/create-catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userUUID: auth.userUUID,
          password: auth.password,
          query: query.trim(),
          provider,
          generationMode,
          model,
          geminiKey: config.apiKeys?.gemini || undefined,
          openrouterKey: config.apiKeys?.openrouter || undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.warnings?.length ? `${data.error}. ${data.warnings.join('. ')}` : data.error || 'Failed to create catalog');
      const catalogs: CatalogConfig[] = data.catalogs || [];
      if (!catalogs.length) throw new Error('No catalogs were generated');
      setConfig((prev) => ({ ...prev, catalogs: [...prev.catalogs, ...catalogs] }));
      setCreated(catalogs);
      setWarnings(data.warnings ?? []);
      toast.success(catalogs.length === 1 ? 'AI Catalog created' : `${catalogs.length} AI Catalogs created`, { description: catalogs.map((one) => one.name).join(', ') });
    } catch (problem: any) {
      setError(problem.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const modelFields = (
    <>
      {hasBothProviders && (
        <Choices label="Provider" value={provider} options={[['openrouter', 'OpenRouter'], ['gemini', 'Gemini']] as const} onChange={(next) => chooseModel({ provider: next, model: usualModel(next) })} />
      )}
      <div>
        <label htmlFor="ai-catalog-model" className="mb-2 block text-[13px] font-medium">Model</label>
        {provider === 'openrouter' ? (
          <>
            <Input id="ai-catalog-model" list="ai-catalog-openrouter-models" value={model} onChange={(event) => handleModelChange(event.target.value)} placeholder={openRouterModelsLoading ? 'Loading models...' : 'e.g. google/gemini-2.5-flash'} className="h-11" />
            <datalist id="ai-catalog-openrouter-models">{openRouterModels.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</datalist>
          </>
        ) : (
          <Select value={model} onValueChange={handleModelChange}>
            <SelectTrigger id="ai-catalog-model" className="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>{GEMINI_MODELS.map((one) => <SelectItem key={one.id} value={one.id}>{one.name}</SelectItem>)}</SelectContent>
          </Select>
        )}
      </div>
    </>
  );

  const toRequest = () => {
    box.current?.focus();
    box.current?.scrollIntoView({ block: 'center' });
  };
  const inCatalogs = new Set(config.catalogs.map((catalog) => catalog.id));
  const studio = { mode, modes: MODES, onMode: setMode };

  if (mode === 'handpicked') {
    const results = lists.view === 'results';
    return (
      <Studio<BuilderMode>
        {...studio}
        hideModes={!!listId}
        modesLocked={lists.view === 'finding'}
        about="Say what you feel like watching and AI picks the titles one by one. The list then keeps itself fresh."
        phone={lists.view === 'start' ? 'both' : results && editing ? 'rail' : 'stage'}
        rail={<HandpickedRail lists={lists} boxRef={box} provider={provider} model={model} modelFields={modelFields} customEndpoint={!!aiCustomEndpoint} />}
        action={(
          <div onClickCapture={() => setEditing(false)}>
            <HandpickedAction lists={lists} provider={provider} model={model} />
            {results && editing && <button type="button" className="mt-1 min-h-11 w-full text-sm text-muted-foreground lg:hidden">Back to the list</button>}
          </div>
        )}
        stage={<HandpickedStage lists={lists} inCatalogs={inCatalogs} onIdea={toRequest} onEdit={() => setEditing(true)} />}
      />
    );
  }

  const examples = EXAMPLE_PROMPTS[generationMode];
  const ideas = Array.from({ length: 4 }, (_, index) => ({ text: examples[(firstExample + index) % examples.length], detail: GENERATION_MODE_OPTIONS.find((one) => one.value === generationMode)!.label }));
  const sources = GENERATION_MODE_OPTIONS.filter((one) => one.value !== 'mal' || jikanEnabled).map((one) => [one.value, one.label] as const);
  const group = (id: string) => ({ open: open === id, onOpen: (on: boolean) => setOpen(on ? id : '') });
  return (
    <Studio<BuilderMode>
      {...studio}
      modesLocked={busy}
      about="Describe a kind of catalog and AI sets the filters. It keeps up with new titles by itself."
      phone={created.length ? 'both' : busy ? 'rail' : 'both'}
      rail={(
        <>
          <RequestBox ref={box} label="Describe the catalog" value={query} onChange={setQuery} onSubmit={() => void handleCreate()} placeholder={ideas[0].text} disabled={busy}>
            <span className="px-1.5 text-[13px] text-muted-foreground">Up to {aiCatalogMaxPerRequest} catalogs at once</span>
          </RequestBox>
          <div className="mt-3">
            <OptionGroup icon={Database} title="Source" value={GENERATION_MODE_OPTIONS.find((one) => one.value === generationMode)!.label} {...group('source')}>
              <Choices
                hidden
                label="Where the titles come from"
                value={generationMode}
                options={sources}
                onChange={(next) => {
                  setGenerationMode(next);
                  setFirstExample(0);
                }}
              />
              {!jikanEnabled && <Note>MAL is turned off on this server.</Note>}
            </OptionGroup>
            <OptionGroup icon={Cpu} title="AI model" value={model.split('/').pop() ?? ''} {...group('model')}>{modelFields}</OptionGroup>
          </div>
        </>
      )}
      action={(
        <div className="space-y-2.5">
          {error && <Problem text={error} />}
          <MainButton busy={busy} disabled={busy || !query.trim()} onClick={() => void handleCreate()}>{busy ? 'Creating' : created.length ? 'Create more' : 'Create'}</MainButton>
        </div>
      )}
      stage={(
        <FiltersStage
          busy={busy}
          created={created}
          warnings={warnings}
          ideas={ideas}
          onIdea={(index) => {
            setQuery(ideas[index].text);
            toRequest();
          }}
          userUUID={auth.userUUID}
        />
      )}
    />
  );
}
