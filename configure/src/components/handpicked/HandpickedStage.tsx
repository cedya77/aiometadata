// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useState } from 'react';
import { ArrowLeft, ArrowUp, Ban, Check, Eye, Film, Loader2, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DialogClose } from '@/components/ui/dialog';
import { Face } from '@/components/users/Face';
import { cn } from '@/lib/utils';
import { CATALOG_PREFIX, titleKey, type BuildJob, type ListOutline, type Mark, type PickKind, type PickedList, type PickedTitle } from './api';
import { Chip, GUTTER, Ideas, Problem, StageHeading } from './Studio';
import type { Handpicked } from './useHandpicked';
import { joined, scheduleText } from './words';

const IDEAS: Array<{ text: string; detail: string; kinds: PickKind[] }> = [
  { text: 'Something cozy for a rainy Sunday, nothing sad', detail: 'Movies', kinds: ['movie'] },
  { text: 'A short, funny show to watch while I cook', detail: 'Shows and anime', kinds: ['series', 'anime'] },
  { text: "Treasure hunts and lost worlds. I've seen the famous ones", detail: 'Movies', kinds: ['movie'] },
  { text: 'Slow-burn mysteries in small towns', detail: 'Shows', kinds: ['series'] },
  { text: 'Anime for someone who has only seen the big ones', detail: 'Anime', kinds: ['anime'] },
];
const ROUND = 'grid place-items-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-colors hover:bg-white hover:text-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';
const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 font-medium transition-colors';

export function HandpickedStage({ lists, inCatalogs, onIdea, onEdit }: {
  lists: Handpicked;
  /** Ids of the catalogs there are, to tell a list that is not among them. */
  inCatalogs: Set<string>;
  onIdea: () => void;
  /** On a phone the request is on a page of its own. */
  onEdit: () => void;
}) {
  if (lists.view === 'finding') return <Finding lists={lists} />;
  if (lists.view === 'results' && lists.list) return <Results key={`${lists.list.id}:${lists.list.version}:${lists.list.builtAt}`} lists={lists} list={lists.list} onEdit={onEdit} />;
  return <Start lists={lists} inCatalogs={inCatalogs} onIdea={onIdea} />;
}

function Start({ lists, inCatalogs, onIdea }: { lists: Handpicked; inCatalogs: Set<string>; onIdea: () => void }) {
  const held = lists.others?.lists ?? [];
  const jobs = lists.others?.jobs ?? [];
  const making = jobs.filter((job) => !held.some((one) => one.id === job.listId));
  return (
    <div className={cn('space-y-11 pb-12 pt-8', GUTTER)}>
      {held.length + making.length > 0 && (
        <section>
          <StageHeading title="Your lists" detail="Open one to change it or find more." />
          <ul className="mt-5 grid gap-4 sm:grid-cols-[repeat(auto-fill,minmax(310px,1fr))]">
            {making.map((job) => <ListCard key={job.listId} name={job.request} detail="Finding titles" busy onOpen={() => lists.open(job.listId)} />)}
            {held.map((one, index) => (
              <ListCard
                key={one.id}
                name={one.name}
                detail={detailOf(one, inCatalogs.has(`${CATALOG_PREFIX}${one.id}`))}
                backdrop={one.backdrop}
                posters={one.posters}
                big={index === 0 && !making.length}
                busy={jobs.some((job) => job.listId === one.id)}
                onOpen={() => lists.open(one.id)}
                onDelete={() => void lists.remove(one.id)}
                added={inCatalogs.has(`${CATALOG_PREFIX}${one.id}`)}
              />
            ))}
          </ul>
        </section>
      )}
      <Ideas
        ideas={IDEAS}
        onPick={(index) => {
          lists.ask({ request: IDEAS[index].text, kinds: IDEAS[index].kinds });
          onIdea();
        }}
      />
    </div>
  );
}

function detailOf(list: ListOutline, added: boolean): string {
  const schedule = scheduleText(list);
  return `${list.count} titles, ${added ? (list.refill === 'low' ? 'adds more when it runs low' : list.refill === 'every' ? `new ones ${schedule.toLowerCase()}` : 'changes only when you ask') : 'not in your catalogs'}`;
}

function ListCard({ name, detail, backdrop, posters = [], big, busy, added, onOpen, onDelete }: {
  name: string;
  detail: string;
  backdrop?: string | null;
  posters?: string[];
  big?: boolean;
  busy?: boolean;
  added?: boolean;
  onOpen: () => void;
  onDelete?: () => void;
}) {
  return (
    <li className={cn('group relative min-w-0', big && 'sm:col-span-full')}>
      <button type="button" onClick={onOpen} className={cn('relative isolate block aspect-video w-full overflow-hidden rounded-2xl bg-zinc-900 text-left text-white', big && 'sm:aspect-auto sm:h-[clamp(250px,36vh,360px)]')}>
        {backdrop
          ? <img src={backdrop} alt="" className="absolute inset-0 h-full w-full object-cover object-[50%_25%] transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none" />
          : <span aria-hidden="true" className="absolute inset-0 flex justify-end gap-1.5 overflow-hidden">{posters.map((poster) => <img key={poster} src={poster} alt="" className="aspect-[2/3] h-full w-auto shrink-0 object-cover" />)}</span>}
        <span aria-hidden="true" className="absolute inset-0 rounded-2xl bg-gradient-to-t from-black/90 via-black/35 to-black/5 ring-1 ring-inset ring-white/10" />
        <span className="absolute inset-x-5 bottom-4">
          <span className={cn('line-clamp-2 break-words text-lg font-semibold leading-tight', big && 'sm:text-[27px] sm:tracking-tight')}>{name}</span>
          <span className="mt-1 flex items-center gap-1.5 text-[13px] text-zinc-300">{busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}{detail}</span>
        </span>
      </button>
      {onDelete && <DeleteList name={name} added={!!added} onDelete={onDelete} className="absolute right-3 top-3 transition-opacity focus-visible:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-visible:opacity-100 [@media(hover:hover)]:group-hover:opacity-100" />}
    </li>
  );
}

function DeleteList({ name, added, onDelete, className }: { name: string; added: boolean; onDelete: () => void; className?: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" title="Delete this list" aria-label={`Delete ${name}`} onClick={() => setAsking(true)} className={cn(ROUND, 'h-11 w-11', className)}><Trash2 className="h-[18px] w-[18px]" aria-hidden="true" /></button>
      <ConfirmDialog
        isOpen={asking}
        onClose={() => setAsking(false)}
        onConfirm={onDelete}
        title="Delete this list?"
        description={`"${name}" and its titles will be gone for good.${added ? ' It also leaves your catalogs, once you save.' : ''} What you marked as seen stays marked.`}
        confirmText="Delete"
        variant="destructive"
      />
    </>
  );
}

const GRID = 'grid grid-cols-2 gap-x-3.5 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(164px,1fr))] sm:gap-x-[18px] sm:gap-y-7';
const WALL = 18;
const LATE: Partial<Record<BuildJob['stage'], string>> = { ordering: 'Putting the best matches first', posters: 'Getting the details' };

function Finding({ lists }: { lists: Handpicked }) {
  const { job, people } = lists;
  const said = (job && LATE[job.stage]) || (job?.angles.length ? `Looking at it from ${job.angles.length} sides` : lists.opening ? 'Opening the list' : 'Reading your request');
  const whose = job && job.versions.length > 1 ? people.find((person) => person.id === job.version)?.name : undefined;
  const posters = job?.posters.slice(0, WALL) ?? [];
  return (
    <div className={cn('pb-12 pt-8', GUTTER)}>
      {!lists.opening && <button type="button" onClick={lists.cancel} className={cn(PILL, 'mb-5 border hover:bg-accent lg:hidden')}><X className="h-4 w-4" aria-hidden="true" />Cancel</button>}
      <div role="status">
        <StageHeading title={said} detail={whose ? `${whose}'s list, ${job!.versions.indexOf(job!.version) + 1} of ${job!.versions.length}` : lists.opening ? undefined : lists.list ? 'Your titles stay as they are until the new ones are ready.' : 'This usually takes under a minute.'} />
      </div>
      <ul className="my-5 flex min-h-10 flex-wrap gap-2">
        {job?.angles.map((angle, index) => (
          <li key={index} title={angle.brief} className={cn('inline-flex min-h-10 items-center gap-2 rounded-full border px-3.5 text-sm', angle.found === null && 'text-muted-foreground')}>
            {angle.found === null ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Looking" /> : <Check className="h-3.5 w-3.5 text-green-500" aria-label="Done" />}
            {angle.label}
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className={GRID}>
        {Array.from({ length: WALL }, (_, index) => (
          <div key={posters[index] ?? index} className={cn('aspect-[2/3] overflow-hidden rounded-xl bg-muted', posters[index] ? 'animate-in fade-in zoom-in-95 duration-300' : 'animate-pulse')}>
            {posters[index] && <img src={posters[index]} alt="" className="h-full w-full object-cover" />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Results({ lists, list, onEdit }: { lists: Handpicked; list: PickedList; onEdit: () => void }) {
  const [angle, setAngle] = useState<number | null>(null);
  const [change, setChange] = useState('');
  const [gone, setGone] = useState<Array<{ title: PickedTitle; mark: Mark; added: Promise<string[]> }>>([]);

  const marked = new Set(gone.map(({ title }) => titleKey(title)));
  const left = list.picks.filter((title) => !marked.has(titleKey(title)));
  const sides = list.angles.map((one, index) => ({ ...one, index, count: left.filter((title) => title.angle === index).length })).filter((one) => one.count > 0);
  const chosen = sides.some((one) => one.index === angle) ? angle : null;
  const visible = chosen === null ? left : left.filter((title) => title.angle === chosen);
  const last = gone[gone.length - 1];
  const backdrop = left.find((title) => title.backdrop)?.backdrop ?? list.backdrop;
  const people = lists.people.filter((person) => list.people.includes(person.id));
  const apart = list.versions.length > 1;

  const mark = (title: PickedTitle, how: Mark) => {
    const added = lists.mark(title, how);
    setGone((held) => [...held, { title, mark: how, added }]);
    added.catch(() => setGone((held) => held.filter((one) => one.title !== title)));
  };
  const undo = () => {
    setGone((held) => held.slice(0, -1));
    last.added.then((watched) => lists.mark(last.title, null, watched).catch(() => setGone((held) => [...held, last])), () => undefined);
  };

  return (
    <>
      <section className={cn('relative isolate flex min-h-[clamp(330px,46vh,480px)] items-end pb-6 pt-24', GUTTER)}>
        {backdrop && <img src={backdrop} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover object-[50%_25%]" />}
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-t from-background via-background/70 to-background/10" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-r from-background/80 to-transparent to-65%" />
        <div className="absolute inset-x-4 top-[max(1rem,env(safe-area-inset-top))] flex justify-between sm:inset-x-8 xl:inset-x-11">
          <button type="button" onClick={lists.leave} className={cn(ROUND, 'h-11 w-11')} aria-label="Back to your lists"><ArrowLeft className="h-5 w-5" aria-hidden="true" /></button>
          <div className="flex gap-2">
            <DeleteList name={list.name} added={!!lists.catalog} onDelete={() => void lists.remove(list.id)} />
            <DialogClose className={cn(ROUND, 'h-11 w-11 lg:hidden')} aria-label="Close"><X className="h-5 w-5" aria-hidden="true" /></DialogClose>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-end gap-x-8 gap-y-5">
          <div className="min-w-0 flex-[1_1_340px]">
            {people.length > 1 && (apart ? (
              <div role="group" aria-label="Whose titles" className="mb-3 flex flex-wrap gap-2">
                {people.filter((person) => list.versions.includes(person.id)).map((person) => (
                  <Chip key={person.id} on={person.id === list.version} onClick={() => lists.showPerson(person.id)} className={cn('pl-1.5', person.id !== list.version && 'bg-background/60')}>
                    <Face name={person.name} avatar={person.avatar} className="h-7 w-7 border-0 text-foreground" />{person.name}
                  </Chip>
                ))}
              </div>
            ) : (
              <p className="mb-3 flex items-center gap-2 text-sm text-foreground/85">
                {people.map((person) => <Face key={person.id} name={person.name} avatar={person.avatar} className="h-7 w-7 border-0" />)}
                For {joined(people.map((person) => person.name))}
              </p>
            ))}
            <h2
              key={list.name}
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              role="textbox"
              aria-label="List name"
              title="Click to rename"
              spellCheck={false}
              onBlur={(event) => {
                lists.rename(event.currentTarget.textContent ?? '');
                if (!event.currentTarget.textContent?.trim()) event.currentTarget.textContent = list.name;
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                event.currentTarget.blur();
              }}
              className="-mx-2 w-fit max-w-full text-balance break-words rounded-lg px-2 text-[clamp(28px,3.4vw,44px)] font-bold leading-[1.12] tracking-tight transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10 focus-visible:outline-none"
            >
              {list.name}
            </h2>
            <p className="mt-2 max-w-[62ch] break-words text-[15px] text-foreground/85">{[list.request, ...list.changes].join(' + ')}</p>
          </div>
          <div className="flex w-full gap-2.5 sm:w-auto">
            <button type="button" onClick={onEdit} className={cn(PILL, 'flex-1 bg-foreground/15 backdrop-blur-sm hover:bg-foreground/25 lg:hidden')}><SlidersHorizontal className="h-4 w-4" aria-hidden="true" />Edit request</button>
            {lists.catalog
              ? <span className={cn(PILL, 'flex-1 bg-green-500/20 text-green-700 backdrop-blur-sm dark:text-green-300')}><Check className="h-4 w-4" aria-hidden="true" />In your catalogs</span>
              : <button type="button" onClick={lists.add} className={cn(PILL, 'flex-1 bg-primary font-semibold text-primary-foreground hover:bg-primary/90')}>Add to catalogs</button>}
          </div>
          {lists.error && <div className="w-full"><Problem text={lists.error} /></div>}
        </div>
      </section>

      {sides.length > 1 && (
        <div role="group" aria-label="Show one side" className={cn('sticky top-0 z-10 flex gap-2 overflow-x-auto bg-background py-3 [scrollbar-width:none]', GUTTER)}>
          <Chip on={chosen === null} onClick={() => setAngle(null)}>All <span className="text-[13px] opacity-60">{left.length}</span></Chip>
          {sides.map((one) => <Chip key={one.index} title={one.brief} on={chosen === one.index} onClick={() => setAngle(one.index)}>{one.label} <span className="text-[13px] opacity-60">{one.count}</span></Chip>)}
        </div>
      )}
      <div className={cn('pb-48 pt-2.5', GUTTER)}>
        {visible.length > 0
          ? <ul className={GRID}>{visible.map((title) => <Title key={titleKey(title)} title={title} onMark={(how) => mark(title, how)} />)}</ul>
          : <p className="py-12 text-center text-muted-foreground">Nothing left on this list. Find more, or change what you asked for.</p>}
        {left.length < list.limit && <div className="mt-9 text-center"><button type="button" onClick={() => void lists.more()} className={cn(PILL, 'border hover:bg-accent')}>Find more titles</button></div>}
      </div>

      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 bg-gradient-to-t from-background from-60% to-transparent px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-14 sm:px-5 lg:left-[400px]">
        <div className="pointer-events-auto mx-auto max-w-[720px] space-y-2">
          {last ? (
            <div role="status" className="flex items-center justify-between gap-3 rounded-full bg-primary py-1 pl-5 pr-1.5 text-sm text-primary-foreground">
              <span className="min-w-0 truncate">{last.title.title} {last.mark === 'seen' ? 'marked as watched' : 'is out of AI lists'}</span>
              <button type="button" onClick={undo} className="min-h-10 shrink-0 rounded-full px-3.5 font-semibold underline-offset-4 hover:underline">Undo</button>
            </div>
          ) : list.suggestions.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] sm:justify-center">
              {list.suggestions.map((one) => <Chip key={one} onClick={() => void lists.find(one)} className="bg-card">{one}</Chip>)}
            </div>
          )}
          <form
            className="flex items-center gap-2 rounded-full border bg-card py-1 pl-5 pr-1 shadow-xl focus-within:border-foreground/40"
            onSubmit={(event) => {
              event.preventDefault();
              if (change.trim()) void lists.find(change.trim());
            }}
          >
            <input value={change} maxLength={300} onChange={(event) => setChange(event.target.value)} aria-label="Change this list" placeholder="Change it, for example: more like Congo" className="h-11 min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground focus-visible:outline-none" />
            <button type="submit" disabled={!change.trim()} aria-label="Update the list" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground disabled:opacity-40"><ArrowUp className="h-5 w-5" aria-hidden="true" /></button>
          </form>
        </div>
      </div>
    </>
  );
}

function Title({ title, onMark }: { title: PickedTitle; onMark: (mark: Mark) => void }) {
  const [broken, setBroken] = useState(false);
  return (
    <li className="min-w-0">
      <div className="group relative grid aspect-[2/3] w-full place-items-center overflow-hidden rounded-xl bg-muted">
        {title.poster && !broken
          ? <img src={title.poster} alt="" loading="lazy" onError={() => setBroken(true)} className="h-full w-full object-cover" />
          : <Film className="h-8 w-8 text-muted-foreground" aria-hidden="true" />}
        <div className="absolute bottom-2 right-2 flex gap-1.5 transition-opacity group-focus-within:opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100">
          <button type="button" title={title.kind === 'series' ? 'Seen it: marks every episode as watched' : 'Seen it: marks it as watched'} aria-label={`Seen ${title.title}`} onClick={() => onMark('seen')} className={cn(ROUND, 'h-10 w-10')}><Eye className="h-[18px] w-[18px]" aria-hidden="true" /></button>
          <button type="button" title="Not for me" aria-label={`${title.title} is not for me`} onClick={() => onMark('no')} className={cn(ROUND, 'h-10 w-10')}><Ban className="h-[18px] w-[18px]" aria-hidden="true" /></button>
        </div>
      </div>
      <h3 className="mt-2.5 break-words text-[14.5px] font-semibold leading-snug">{title.title}</h3>
      <p className="text-[13px] text-muted-foreground">{[title.year, title.genre].filter(Boolean).join(', ')}</p>
      {title.reason && <p className="mt-1 break-words text-[13.5px] leading-normal text-foreground/75">{title.reason}</p>}
    </li>
  );
}
