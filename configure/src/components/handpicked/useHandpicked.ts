// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useConfig, type CatalogConfig } from '@/contexts/ConfigContext';
import { withoutCatalog } from '@/lib/removeCatalog';
import {
  CATALOG_PREFIX, handpickedApi, isRunning,
  type Asked, type BuildJob, type ListOutline, type Mark, type Options, type Person, type PickKind, type PickedList, type PickedTitle, type Provider, type SaveRequest, type Settings,
} from './api';

const POLL = 1000;
const SAVE_AFTER = 500;
const failed = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong');

const FRESH: Settings = { limit: 40, refill: 'low', everyHours: 24 };
const USUAL: Options = { useTaste: true, skipSeen: true, histories: {}, unfinished: 'note', web: '', thinking: 'low', renown: 'some', minScore: null };
const YOU: Person = { id: '', name: 'You', services: [{ id: 'local', name: 'This server', animeOnly: false }], history: ['local'] };

/** What became of the last change to an open list. */
export type ChangeNote = 'saved' | 'next' | 'page';

/** Changes that only a search can act on. */
const SHAPES_SEARCH: ReadonlyArray<keyof SaveRequest> = ['useTaste', 'histories', 'unfinished', 'web', 'thinking', 'renown', 'minScore', 'provider', 'model'];

export type View = 'start' | 'finding' | 'results';

interface Input {
  active: boolean;
  listId?: string;
  provider: Provider;
  model: string;
  /** A list that is opened brings the model it was made with; nothing goes back to the usual one. */
  onModel: (provider?: Provider, model?: string) => void;
}

/** Everything about the picked lists: the request being written, the one that is open, and what the server makes of it. */
export function useHandpicked({ active, listId, provider, model, onModel }: Input) {
  const { config, setConfig, auth } = useConfig();
  const api = useMemo(() => handpickedApi({ userUUID: auth.userUUID, password: auth.password }), [auth.userUUID, auth.password]);
  const keys = { geminiKey: config.apiKeys?.gemini || undefined, openrouterKey: config.apiKeys?.openrouter || undefined };

  const kept = listId ? config.catalogs.find((one) => one.id === `${CATALOG_PREFIX}${listId}`)?.metadata?.handpicked : undefined;
  const [asked, setAsked] = useState<Asked>({ request: kept?.request ?? '', kinds: kept?.kinds ?? ['movie'], people: [''], apart: false });
  const [options, setOptions] = useState<Options>(USUAL);
  const [usual, setUsual] = useState<Options>(USUAL);
  const [settings, setSettings] = useState<Settings>(FRESH);
  const [home, setHome] = useState(true);
  const [people, setPeople] = useState<Person[]>([YOU]);
  const [watched, setWatched] = useState<Record<string, Record<PickKind, number>>>({});
  const [others, setOthers] = useState<{ lists: ListOutline[]; jobs: BuildJob[] } | null>(null);

  const [view, setView] = useState<View>(listId ? 'finding' : 'start');
  const [id, setId] = useState(listId);
  const [person, setPerson] = useState('');
  const [list, setList] = useState<PickedList | null>(null);
  const [job, setJob] = useState<BuildJob | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<ChangeNote | null>(null);
  const opened = useRef(!!listId);

  useEffect(() => {
    if (!active || !auth.userUUID) return;
    const stop = new AbortController();
    api.setup(stop.signal).then((setup) => {
      setPeople(setup.people);
      setUsual(setup.options);
      if (!opened.current) setOptions(setup.options);
    }).catch((problem) => !stop.signal.aborted && setError(failed(problem)));
    api.watched(stop.signal).then((answer) => setWatched(answer.watched)).catch(() => undefined);
    return () => stop.abort();
  }, [active, api, auth.userUUID]);

  useEffect(() => {
    if (!active || view !== 'start' || !auth.userUUID) return;
    const stop = new AbortController();
    api.lists(stop.signal).then(setOthers).catch(() => undefined);
    return () => stop.abort();
  }, [active, api, view, auth.userUUID]);

  const show = useCallback((next: PickedList) => {
    setList(next);
    setNote(null);
    setPerson(next.version);
    setAsked({ request: next.request, kinds: next.kinds, people: next.people, apart: next.apart });
    setOptions({ useTaste: next.useTaste, skipSeen: next.skipSeen, histories: next.histories, unfinished: next.unfinished, web: next.web, thinking: next.thinking, renown: next.renown, minScore: next.minScore ?? null });
    setSettings({ limit: next.limit, refill: next.refill, everyHours: next.everyHours });
    onModel(next.provider, next.model);
  }, [onModel]);

  useEffect(() => {
    if (!active || view !== 'finding' || !id || starting) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let missed = 0;
    const poll = async () => {
      try {
        const answer = await api.list(id, person, stop.signal);
        if (stop.signal.aborted) return;
        missed = 0;
        setJob(answer.job);
        if (!isRunning(answer.job)) {
          if (answer.list) show(answer.list);
          setError(answer.job?.stage === 'error' ? answer.job.error || 'The list could not be made' : null);
          setView(answer.list ? 'results' : 'start');
          return;
        }
      } catch (problem) {
        if (stop.signal.aborted) return;
        missed += 1;
        if (missed > 3 || !job) {
          setError(kept ? 'This list is not on the server any more. Find titles again to fill it.' : failed(problem));
          setView('start');
          return;
        }
      }
      timer = setTimeout(poll, POLL);
    };
    void poll();
    return () => {
      stop.abort();
      clearTimeout(timer);
    };
  }, [active, api, id, view, starting, show]); // eslint-disable-line react-hooks/exhaustive-deps

  // Changes to an open list are kept as they are made; the last of a quick few is what is sent.
  const pending = useRef<{ id: string; change: SaveRequest; timer: ReturnType<typeof setTimeout> } | null>(null);
  const flush = useCallback(() => {
    const held = pending.current;
    if (!held) return;
    clearTimeout(held.timer);
    pending.current = null;
    api.save(held.id, held.change).then((answer) => {
      setNote((before) => (before === 'next' || SHAPES_SEARCH.some((key) => key in held.change) ? 'next' : before ?? 'saved'));
      setList((open) => (open?.id === held.id && open.version === answer.list.version ? answer.list : open));
    }).catch((problem) => setError(failed(problem)));
  }, [api]);
  useEffect(() => flush, [flush]);
  const save = useCallback((change: SaveRequest) => {
    if (!list) return;
    if (pending.current && pending.current.id !== list.id) flush();
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { id: list.id, change: { ...pending.current?.change, ...change, person }, timer: setTimeout(flush, SAVE_AFTER) };
  }, [list, person, flush]);

  useEffect(() => {
    if (list && (list.provider !== provider || list.model !== model) && model) save({ provider, model });
  }, [provider, model]); // eslint-disable-line react-hooks/exhaustive-deps

  const catalogId = id ? `${CATALOG_PREFIX}${id}` : '';
  const catalog = config.catalogs.find((one) => one.id === catalogId);
  const changeCatalog = (change: Partial<CatalogConfig>) => setConfig((prev) => ({
    ...prev,
    catalogs: prev.catalogs.map((one) => (one.id === catalogId ? { ...one, ...change } : one)),
  }));
  const catalogShape = (from: Asked) => ({ type: from.kinds.length === 1 ? from.kinds[0] : 'all' as const, handpicked: { request: from.request, kinds: from.kinds } });

  /** The request was changed since the open list was made from it. */
  const edited = !!list && JSON.stringify([asked.request.trim(), asked.kinds, asked.people, asked.apart]) !== JSON.stringify([list.request, list.kinds, list.people, list.apart]);

  /** A changed request makes a list of its own, so the open one is only replaced when that is asked for. */
  const find = async (change?: string, replace = false) => {
    const apart = edited && !change && !replace;
    const from = change && list ? { request: list.request, kinds: list.kinds, people: list.people, apart: list.apart } : asked;
    const request = from.request.trim();
    if (starting || !request) return;
    flush();
    setError(null);
    setJob(null);
    setStarting(true);
    setView('finding');
    if (apart) {
      setHome(catalog ? catalog.showInHome : home);
      setList(null);
      setPerson('');
      setId(undefined);
    }
    try {
      const answer = await api.build({ ...from, ...options, ...settings, request, change, id: apart ? undefined : id, provider, model, ...keys });
      setId(answer.job.listId);
      setJob(answer.job);
      if (catalog && !apart) {
        const { type, handpicked } = catalogShape({ ...from, request });
        changeCatalog({ type, metadata: { ...catalog.metadata, handpicked } });
      }
    } catch (problem) {
      setError(failed(problem));
      setView(list && !apart ? 'results' : 'start');
    } finally {
      setStarting(false);
    }
  };

  /** Leaves the open list for a new one. */
  const leave = () => {
    flush();
    setError(null);
    setList(null);
    setNote(null);
    setJob(null);
    setPerson('');
    setId(undefined);
    setAsked({ request: '', kinds: ['movie'], people: [''], apart: false });
    setOptions(usual);
    setSettings(FRESH);
    setHome(true);
    onModel();
    setView('start');
  };

  return {
    view, asked, options, settings, people, watched, others, list, job, person, error, catalog, note,
    edited,
    /** An existing list is being read, and nothing is being looked for. */
    opening: view === 'finding' && !job && !starting,
    home: catalog ? catalog.showInHome : home,
    ready: !starting && !!asked.request.trim(),
    ask: (change: Partial<Asked>) => setAsked((held) => ({ ...held, ...change })),
    setOptions: (change: Partial<Options>) => {
      setOptions((held) => ({ ...held, ...change }));
      save(change);
    },
    setSettings: (change: Partial<Settings>) => {
      setSettings((held) => ({ ...held, ...change }));
      save(change);
    },
    setHome: (on: boolean) => {
      if (!catalog) return setHome(on);
      changeCatalog({ showInHome: on });
      setNote((before) => (before === 'next' ? before : 'page'));
    },
    find,
    more: async () => {
      if (!id) return;
      setError(null);
      try {
        setJob((await api.more(id, person, keys)).job);
        setView('finding');
      } catch (problem) {
        setError(failed(problem));
      }
    },
    cancel: () => {
      if (id) void api.cancel(id).catch(() => undefined);
      setJob(null);
      if (!list && !catalog) setId(undefined);
      setView(list ? 'results' : 'start');
    },
    open: (next: string) => {
      opened.current = true;
      setError(null);
      setList(null);
      setJob(null);
      setPerson('');
      setId(next);
      setView('finding');
    },
    leave,
    /** Deletes a list, and the catalog it is in with it. */
    remove: async (gone: string) => {
      if (pending.current?.id === gone) {
        clearTimeout(pending.current.timer);
        pending.current = null;
      }
      try {
        await api.remove(gone);
      } catch (problem) {
        setError(failed(problem));
        return;
      }
      setConfig((prev) => {
        const held = prev.catalogs.find((one) => one.id === `${CATALOG_PREFIX}${gone}`);
        return held ? { ...prev, catalogs: withoutCatalog(prev.catalogs, held) } : prev;
      });
      setOthers((held) => held && { lists: held.lists.filter((one) => one.id !== gone), jobs: held.jobs.filter((one) => one.listId !== gone) });
      if (id === gone) leave();
    },
    showPerson: (next: string) => {
      if (!id) return;
      flush();
      setPerson(next);
      void api.list(id, next, new AbortController().signal).then((answer) => answer.list && show(answer.list)).catch((problem) => setError(failed(problem)));
    },
    rename: (typed: string) => {
      const name = typed.replace(/\s+/g, ' ').trim().slice(0, 80);
      if (!list || !name || name === list.name) return;
      setList({ ...list, name });
      if (catalog) {
        changeCatalog({ name });
        setNote((before) => (before === 'next' ? before : 'page'));
      }
      save({ name });
    },
    add: () => {
      if (!list || catalog) return;
      const { type, handpicked } = catalogShape(list);
      setConfig((prev) => ({
        ...prev,
        catalogs: [...prev.catalogs, { id: catalogId, name: list.name, type, enabled: true, showInHome: home, source: 'handpicked', metadata: { handpicked } }],
      }));
    },
    mark: async (title: PickedTitle, mark: Mark | null, watched?: string[]): Promise<string[]> => {
      if (!id) return [];
      try {
        return (await api.mark(id, person, title, mark, watched)).watched;
      } catch (problem) {
        setError(failed(problem));
        throw problem;
      }
    },
  };
}

export type Handpicked = ReturnType<typeof useHandpicked>;
