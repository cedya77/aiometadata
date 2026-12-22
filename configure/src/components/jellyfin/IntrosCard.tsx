// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useId, useMemo, useState } from 'react';
import { ChevronRight, Plus, Trash2 } from 'lucide-react';
import {
  INTRO_CHANNELS, INTRO_FORMATS, guessIntroClip, introFileName, introFormat, introFormatsOf, newIntroClipId,
  type IntroClip, type IntroKind,
} from '@shared/introFormats';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useConfig } from '@/contexts/ConfigContext';
import { cn } from '@/lib/utils';

const FALLBACK = 'fallback';
const ANY_LAYOUT = 'any';
const PICK = 'pick';

const GROUPS: Array<{ kind: IntroKind; title: string; hint: (n: number) => string; chip: string }> = [
  { kind: 'picture', title: 'Picture', hint: (n) => `${n} ${n === 1 ? 'clip' : 'clips'} · one plays when the picture format matches`, chip: 'bg-sky-500/15 text-sky-200' },
  { kind: 'sound', title: 'Sound', hint: (n) => `${n} ${n === 1 ? 'clip' : 'clips'} · one plays when the sound format matches`, chip: 'bg-orange-500/15 text-orange-200' },
  { kind: 'fallback', title: 'Fallback', hint: () => 'the first one plays when nothing else matches', chip: 'bg-muted text-foreground/80' },
];
const CHIP_OF = Object.fromEntries(GROUPS.map((g) => [g.kind, g.chip])) as Record<IntroKind, string>;

const looksPlayable = (url: string): boolean => /^https?:\/\/\S+$/i.test(url.trim());
const layoutLabel = (channels?: number): string | undefined => INTRO_CHANNELS.find(([n]) => n === channels)?.[1];

function chipText(clip: Pick<IntroClip, 'kind' | 'format' | 'channels'>): string {
  if (clip.kind === 'fallback') return 'Any version';
  const short = introFormat(clip.format)?.short ?? 'Pick a format';
  const layout = clip.kind === 'sound' ? layoutLabel(clip.channels) : undefined;
  return layout ? `${short} · ${layout}` : short;
}

// The order a format sorts in, larger layouts first. Clips of one format keep their saved order, which is the order they are picked in.
const FORMAT_RANK = new Map(INTRO_FORMATS.map((f, i) => [f.key, i]));
const rankOf = (clip: IntroClip): number => (FORMAT_RANK.get(clip.format ?? '') ?? 0) * 100 - (clip.channels ?? 0);

function FormatSelect({ id, value, onChange, placeholder }: { id?: string; value: string; onChange: (value: string) => void; placeholder?: boolean }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} aria-label="Plays for" className="h-9 text-sm">
        <SelectValue placeholder="Pick a format" />
      </SelectTrigger>
      <SelectContent>
        {placeholder ? <SelectItem value={PICK} disabled>Pick a format</SelectItem> : null}
        {(['picture', 'sound'] as const).map((kind) => (
          <SelectGroup key={kind}>
            <SelectLabel>{kind === 'picture' ? 'Picture' : 'Sound'}</SelectLabel>
            {introFormatsOf(kind).map((f) => <SelectItem key={f.key} value={f.key}>{f.label}</SelectItem>)}
          </SelectGroup>
        ))}
        <SelectGroup>
          <SelectLabel>Other</SelectLabel>
          <SelectItem value={FALLBACK}>Fallback, any version</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** The kind, format and layout a "Plays for" choice sets. */
function playsFor(value: string, channels?: number): Pick<IntroClip, 'kind' | 'format' | 'channels'> {
  if (value === FALLBACK) return { kind: 'fallback', format: undefined, channels: undefined };
  const format = introFormat(value);
  if (!format) return { kind: 'fallback', format: undefined, channels: undefined };
  return { kind: format.kind, format: format.key, channels: format.kind === 'sound' ? channels : undefined };
}

function ClipEditor({ clip, onChange, onRemove, onDone }: {
  clip: IntroClip;
  onChange: (change: Partial<IntroClip>) => void;
  onRemove: () => void;
  onDone: () => void;
}) {
  const id = useId();
  const badUrl = clip.url.trim() !== '' && !looksPlayable(clip.url);
  return (
    <div className="mx-3 mb-2.5 mt-1 space-y-3 rounded-lg border bg-background/60 p-3.5">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-link`} className="text-xs">Link</Label>
        <Input
          id={`${id}-link`}
          value={clip.url}
          onChange={(e) => onChange({ url: e.target.value })}
          placeholder="https://example.com/intros/atmos-7.1.mkv"
          className={cn('h-9 font-mono text-xs', badUrl && 'border-destructive')}
        />
        {badUrl ? <p className="text-xs text-destructive">Needs to be an http or https link.</p> : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-format`} className="text-xs">Plays for</Label>
          <FormatSelect
            id={`${id}-format`}
            value={clip.kind === 'fallback' ? FALLBACK : clip.format ?? FALLBACK}
            onChange={(value) => onChange(playsFor(value, clip.channels))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-layout`} className="text-xs">Speakers</Label>
          <Select
            value={clip.kind === 'sound' && clip.channels ? String(clip.channels) : ANY_LAYOUT}
            onValueChange={(v) => onChange({ channels: v === ANY_LAYOUT ? undefined : Number(v) })}
            disabled={clip.kind !== 'sound'}
          >
            <SelectTrigger id={`${id}-layout`} aria-label="Speakers" className="h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY_LAYOUT}>{clip.kind === 'sound' ? 'Any layout' : 'Sound clips only'}</SelectItem>
              {INTRO_CHANNELS.map(([n, label]) => <SelectItem key={n} value={String(n)}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-name`} className="text-xs">Name <span className="font-normal text-muted-foreground">optional</span></Label>
          <Input
            id={`${id}-name`}
            value={clip.name ?? ''}
            onChange={(e) => onChange({ name: e.target.value || undefined })}
            placeholder={introFileName(clip.url) || 'Name'}
            className="h-9 text-sm"
          />
        </div>
      </div>
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" className="gap-1.5 text-destructive hover:text-destructive" onClick={onRemove}>
          <Trash2 className="h-4 w-4" /> Remove clip
        </Button>
        <Button variant="outline" size="sm" onClick={onDone}>Done</Button>
      </div>
    </div>
  );
}

interface Pasted {
  line: string;
  url: string;
  ok: boolean;
  known: boolean;
  clip: Pick<IntroClip, 'kind' | 'format' | 'channels' | 'name'> | null;
}

function AddClips({ existing, onAdd, onCancel }: { existing: IntroClip[]; onAdd: (clips: IntroClip[]) => void; onCancel?: () => void }) {
  const id = useId();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<Record<string, string>>({});
  const known = useMemo(() => new Set(existing.map((c) => c.url.trim())), [existing]);
  const pasted: Pasted[] = useMemo(() => {
    const seen = new Set<string>();
    return text.split(/\r?\n/).map((l) => l.trim()).filter((line) => line && !seen.has(line) && seen.add(line)).map((line) => {
      const ok = looksPlayable(line);
      const choice = picked[line];
      const guess = ok ? guessIntroClip(line) : null;
      const clip = choice ? { ...playsFor(choice, guess?.channels), name: guess?.name } : guess;
      return { line, url: line, ok, known: known.has(line), clip };
    });
  }, [text, picked, known]);
  const ready = pasted.filter((p) => p.ok && !p.known && p.clip);

  return (
    <div className="mx-4 mb-4 space-y-3 rounded-lg border bg-background/60 p-4">
      <Label htmlFor={`${id}-paste`} className="text-sm">Paste links, one per line</Label>
      <textarea
        id={`${id}-paste`}
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'https://example.com/intros/Atmos-TrueHD-7.1-Shattered.mkv\nhttps://example.com/intros/DTS-HD-MA-5.1-Anthem.mkv'}
        className="w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      />
      {pasted.length ? (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Read from the file names. Change anything after adding.</p>
          {pasted.map((p) => (
            <div key={p.line} className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md bg-muted/40 px-2.5 py-1">
              {p.ok && !p.known && !p.clip ? (
                <div className="w-full shrink-0 sm:w-44">
                  <FormatSelect value={PICK} placeholder onChange={(v) => setPicked((prev) => ({ ...prev, [p.line]: v }))} />
                </div>
              ) : (
                <span className={cn('shrink-0 rounded-md px-2 py-0.5 text-xs font-medium', p.clip ? CHIP_OF[p.clip.kind] : 'bg-muted text-muted-foreground')}>
                  {p.clip ? chipText(p.clip) : 'Not a link'}
                </span>
              )}
              <span className="min-w-0 flex-1 basis-32 truncate font-mono text-xs text-foreground/80">{p.ok ? introFileName(p.url) : p.line}</span>
              <span className={cn('shrink-0 text-xs', p.ok && !p.known && !p.clip ? 'text-amber-300' : 'text-muted-foreground')}>
                {p.known ? 'Already added' : !p.ok ? 'Skipped' : !p.clip ? 'Not in the name' : ''}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        {onCancel ? <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button> : null}
        <Button
          size="sm"
          disabled={!ready.length}
          onClick={() => {
            onAdd(ready.map((p) => ({ id: newIntroClipId(), url: p.url, ...p.clip! })));
            setText('');
            setPicked({});
          }}
        >
          {ready.length ? `Add ${ready.length} ${ready.length === 1 ? 'clip' : 'clips'}` : 'Add clips'}
        </Button>
      </div>
    </div>
  );
}

export function IntrosCard() {
  const { config, setConfig } = useConfig();
  const clips: IntroClip[] = config.jellyfinIntros ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [how, setHow] = useState(false);
  const howId = useId();
  const save = (next: IntroClip[]) => setConfig((prev) => ({ ...prev, jellyfinIntros: next.length ? next : undefined }));
  const showAdd = adding || clips.length === 0;

  return (
    <div id="intros" className="py-4">
      <div className="flex items-start justify-between gap-4 px-4 pb-3">
        <div>
          <p className="text-sm font-medium">Intros before films</p>
          <p className="text-sm text-muted-foreground">Clips an app plays before a film, matched to the picture and sound of the version about to play.</p>
        </div>
        {clips.length ? (
          <Button variant="outline" size="sm" className="shrink-0 gap-1.5" aria-expanded={showAdd} onClick={() => setAdding((v) => !v)}>
            <Plus className="h-4 w-4" /> Add clips
          </Button>
        ) : null}
      </div>

      {showAdd ? (
        <AddClips
          existing={clips}
          onAdd={(added) => { save([...clips, ...added]); setAdding(false); }}
          onCancel={clips.length ? () => setAdding(false) : undefined}
        />
      ) : null}

      {GROUPS.map((group) => {
        const members = clips
          .map((clip, index) => ({ clip, index }))
          .filter(({ clip }) => clip.kind === group.kind)
          .sort((a, b) => rankOf(a.clip) - rankOf(b.clip) || a.index - b.index)
          .map(({ clip }) => clip);
        if (!members.length) return null;
        return (
          <section key={group.kind} className="border-t">
            <div className="flex items-baseline gap-2 px-4 pb-1.5 pt-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground/80">{group.title}</h3>
              <span className="text-xs text-muted-foreground">{group.hint(members.length)}</span>
            </div>
            <ul className="px-2 pb-2.5">
              {members.map((clip) => {
                const isOpen = open === clip.id;
                const file = introFileName(clip.url);
                return (
                  <li key={clip.id}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : clip.id)}
                      className={cn('flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-1.5 text-left hover:bg-muted/50', isOpen && 'bg-muted/50')}
                    >
                      <span className="flex shrink-0 sm:w-44">
                        <span className={cn('truncate rounded-md px-2 py-0.5 text-xs font-medium', group.chip)}>{chipText(clip)}</span>
                      </span>
                      <span className="flex min-w-0 flex-1 items-baseline gap-2.5 overflow-hidden">
                        <span className="truncate text-sm font-medium">{clip.name || file || 'No link yet'}</span>
                        {clip.name && file ? <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">{file}</span> : null}
                      </span>
                      <ChevronRight className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')} aria-hidden />
                    </button>
                    {isOpen ? (
                      <ClipEditor
                        clip={clip}
                        onChange={(change) => save(clips.map((c) => (c.id === clip.id ? { ...c, ...change } : c)))}
                        onRemove={() => { save(clips.filter((c) => c.id !== clip.id)); setOpen(null); }}
                        onDone={() => setOpen(null)}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      <div className={cn('space-y-2.5 px-4 pt-3.5', clips.length && 'border-t')}>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Up to one picture clip and one sound clip play, chosen for the version the app is about to play. Only apps that ask for intros play them.{' '}
          <button
            type="button"
            aria-expanded={how}
            aria-controls={howId}
            onClick={() => setHow((v) => !v)}
            className="whitespace-nowrap font-medium text-foreground/70 underline decoration-dotted underline-offset-4 hover:text-foreground"
          >
            {how ? 'Less' : 'How clips are picked'}
          </button>
        </p>
        {how ? (
          <ul id={howId} className="max-w-prose list-disc space-y-1 pl-4 text-xs leading-relaxed text-muted-foreground">
            <li>The version the app names when it asks, or else the film&apos;s first version.</li>
            <li>A version with no clip of its own takes the nearest one it contains: HDR10 for Dolby Vision, TrueHD for Atmos, DTS-HD MA for DTS:X.</li>
            <li>Sound clips prefer the version&apos;s exact speaker layout, then any layout, then the nearest smaller one. Of two equal clips, the one listed first plays.</li>
            <li>When nothing matches, the first fallback clip plays.</li>
            <li>Links need to be direct video files or HLS playlists.</li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}
