// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useId, type ReactNode, type Ref } from 'react';
import { AlertCircle, ChevronDown, Loader2, Sparkles, X, type LucideIcon } from 'lucide-react';
import { DialogClose, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { moveRadio, radioTabIndex } from '@/lib/radioKeys';
import { cn } from '@/lib/utils';

export const GUTTER = 'px-4 sm:px-8 xl:px-11';
/** A slim scrollbar in the page's own colours, where a system draws a wide light one. */
const SCROLLS = '[scrollbar-color:hsl(var(--muted-foreground)/0.35)_transparent] [scrollbar-width:thin]';

interface StudioProps<M extends string> {
  mode: M;
  modes: ReadonlyArray<readonly [M, string]>;
  onMode: (mode: M) => void;
  /** Set while the modes cannot be left; without it there is nothing to choose. */
  modesLocked?: boolean;
  hideModes?: boolean;
  about: string;
  rail: ReactNode;
  action: ReactNode;
  stage: ReactNode;
  /** On a phone only one side fits: the options, the results, or the options with what is below them. */
  phone: 'both' | 'rail' | 'stage';
}

/** The request and its options on the left, what comes of them on the right. Neither side moves when the mode changes. */
export function Studio<M extends string>({ mode, modes, onMode, modesLocked, hideModes, about, rail, action, stage, phone }: StudioProps<M>) {
  const at = modes.findIndex(([value]) => value === mode);
  return (
    <div className={cn('h-full overflow-y-auto overflow-x-hidden lg:grid lg:grid-cols-[400px_minmax(0,1fr)] lg:overflow-hidden', SCROLLS)}>
      <aside aria-label="Your request" className={cn('flex-col bg-background lg:flex lg:min-h-0 lg:border-r lg:bg-card', phone === 'stage' ? 'hidden' : 'flex', phone === 'rail' && 'min-h-full')}>
        <header className="flex h-16 shrink-0 items-center gap-2.5 pl-5 pr-3 pt-[env(safe-area-inset-top)]">
          <Sparkles className="h-5 w-5 text-purple-400" aria-hidden="true" />
          <DialogTitle className="text-base font-semibold">AI Catalog</DialogTitle>
          <DialogDescription className="sr-only">Have AI pick titles for a list, or set the filters of a catalog.</DialogDescription>
          <DialogClose aria-label="Close" className="ml-auto grid h-11 w-11 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"><X className="h-5 w-5" aria-hidden="true" /></DialogClose>
        </header>
        <div className={cn('flex-1 px-4 pb-5 sm:px-5 lg:min-h-0 lg:overflow-y-auto', SCROLLS)}>
          {!hideModes && (
            <div role="radiogroup" aria-label="How the catalog is made" onKeyDown={moveRadio} className="relative grid grid-cols-2 rounded-xl bg-muted/60 p-1">
              <span aria-hidden="true" className="absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-accent shadow-sm ring-1 ring-foreground/10 transition-transform duration-200 motion-reduce:transition-none" style={{ transform: `translateX(${at * 100}%)` }} />
              {modes.map(([value, label], index) => (
                <button key={value} type="button" role="radio" aria-checked={value === mode} tabIndex={radioTabIndex(value === mode, index, true)} disabled={modesLocked} onClick={() => onMode(value)} className={cn('relative min-h-11 rounded-lg text-sm font-medium transition-colors disabled:cursor-not-allowed', value === mode ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {/* Two lines whatever it says, so nothing below it moves. */}
          <p className="my-3.5 min-h-10 px-0.5 text-[13px] leading-5 text-muted-foreground">{about}</p>
          {rail}
        </div>
        <div className="sticky bottom-0 z-10 shrink-0 border-t bg-background px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3.5 sm:px-5 lg:static lg:bg-card">{action}</div>
      </aside>
      <section aria-label="Titles" className={cn('relative lg:block lg:min-h-0 lg:overflow-y-auto', SCROLLS, phone === 'rail' && 'hidden')}>{stage}</section>
    </div>
  );
}

export function RequestBox({ ref, label, value, onChange, onSubmit, placeholder, disabled, children }: {
  ref?: Ref<HTMLTextAreaElement>;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="rounded-2xl border bg-card transition-colors focus-within:border-foreground/40 lg:bg-background">
      {/* The copy of the text behind the box is what makes it as tall as what is typed. */}
      <div data-text={`${value}\n`} className={cn('grid max-h-72 min-h-32 overflow-y-auto rounded-t-2xl text-base leading-6 after:invisible after:col-start-1 after:row-start-1 after:whitespace-pre-wrap after:break-words after:px-4 after:pt-3.5 after:content-[attr(data-text)]', SCROLLS)}>
        <textarea
          ref={ref}
          aria-label={label}
          value={value}
          maxLength={1000}
          disabled={disabled}
          rows={1}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            onSubmit();
          }}
          placeholder={placeholder}
          className="col-start-1 row-start-1 block w-full min-w-0 resize-none overflow-hidden break-words bg-transparent px-4 pt-3.5 placeholder:text-muted-foreground focus-visible:outline-none disabled:opacity-60"
        />
      </div>
      <div className="flex min-h-12 flex-wrap items-center gap-1.5 px-2.5 pb-2.5 pt-2">{children}</div>
    </div>
  );
}

const CHIP = 'inline-flex min-h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors disabled:cursor-default';
const chipTone = (on: boolean) => (on ? 'border-primary bg-primary font-medium text-primary-foreground' : 'text-muted-foreground hover:border-foreground/30 hover:text-foreground');

export function Chip({ on = false, onClick, title, className, children }: { on?: boolean; onClick: () => void; title?: string; className?: string; children: ReactNode }) {
  return <button type="button" aria-pressed={on} title={title} onClick={onClick} className={cn(CHIP, chipTone(on), className)}>{children}</button>;
}

/** One choice out of a few, all of them in sight. */
export function Choices<T extends string | number>({ label, hidden, value, options, onChange }: {
  label: string;
  /** The label is for screen readers only, where the row's own heading says it. */
  hidden?: boolean;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div>
      <p id={id} className={hidden ? 'sr-only' : 'mb-2 text-[13px] font-medium'}>{label}</p>
      <div role="radiogroup" aria-labelledby={id} onKeyDown={moveRadio} className="flex flex-wrap gap-1.5">
        {options.map(([option, text], index) => (
          <button key={option} type="button" role="radio" aria-checked={value === option} tabIndex={radioTabIndex(value === option, index, options.some(([one]) => one === value))} onClick={() => onChange(option)} className={cn(CHIP, chipTone(value === option))}>{text}</button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({ label, detail, on, onChange }: { label: string; detail: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-11 w-full items-center gap-3 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{label}</span>
        <span className="block text-[13px] text-muted-foreground">{detail}</span>
      </span>
      <span aria-hidden="true" className={cn('relative h-6 w-10 shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-muted-foreground/30')}>
        <span className={cn('absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-background transition-transform', on && 'translate-x-4')} />
      </span>
    </button>
  );
}

/** A row that says what is chosen, and opens to change it. */
export function OptionGroup({ icon: Icon, title, value, open, onOpen, children }: { icon: LucideIcon; title: string; value: string; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="border-b">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => onOpen(!open)} className="flex min-h-14 w-full items-center gap-3 text-left">
        <Icon className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="shrink-0 text-[15px] font-medium">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground">{value}</span>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && <div id={id} className="space-y-4 pb-5 pt-1">{children}</div>}
    </div>
  );
}

export const Note = ({ children }: { children: ReactNode }) => <p className="text-[13px] leading-5 text-muted-foreground">{children}</p>;

export function MainButton({ busy, icon: Icon = Sparkles, disabled, quiet, onClick, children }: { busy?: boolean; icon?: LucideIcon; disabled?: boolean; quiet?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn('flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl font-semibold transition-colors disabled:opacity-40', quiet ? 'bg-accent hover:bg-accent/70' : 'bg-primary text-primary-foreground hover:bg-primary/90')}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function Problem({ text }: { text: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl bg-destructive/15 p-3 text-sm text-red-500 dark:text-red-300">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}</span>
    </div>
  );
}

export function StageHeading({ title, detail }: { title: ReactNode; detail?: ReactNode }) {
  return (
    <div>
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {detail && <p className="mt-0.5 text-[15px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

export interface Idea {
  text: string;
  detail: string;
}

export function Ideas({ ideas, onPick }: { ideas: Idea[]; onPick: (index: number) => void }) {
  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight">Try one of these</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(230px,1fr))]">
        {ideas.map((idea, index) => (
          <button key={idea.text} type="button" onClick={() => onPick(index)} className="flex min-h-[104px] flex-col justify-between gap-3 rounded-2xl border bg-card p-4 text-left font-medium transition-colors hover:border-foreground/30">
            <span className="text-pretty">{idea.text}</span>
            <span className="text-[13px] font-normal text-muted-foreground">{idea.detail}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
