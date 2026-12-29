// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useState, type ReactNode, type Ref } from 'react';
import { Check, Clock, Cpu, Globe, History, List, Users, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Face } from '@/components/users/Face';
import { useWebSearch } from '@/hooks/useWebSearch';
import type { Options, Person, PickKind, Provider, Refill } from './api';
import { Chip, Choices, MainButton, Note, OptionGroup, Problem, RequestBox, Toggle } from './Studio';
import type { ChangeNote, Handpicked } from './useHandpicked';
import { joined, scheduleText } from './words';

const KINDS: Array<[PickKind, string]> = [['movie', 'Movies'], ['series', 'Shows'], ['anime', 'Anime']];
const UNFINISHED: Array<[Options['unfinished'], string]> = [['ignore', 'Ignore'], ['note', 'Mention it'], ['mild', 'Count a little'], ['dislike', 'Count against']];
const THINKING: Array<[Options['thinking'], string]> = [['none', 'Off'], ['minimal', 'Minimal'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
const RENOWN: Array<[Options['renown'], string]> = [['any', 'Anything'], ['some', 'Fairly known'], ['popular', 'Popular only']];
const LIMITS = [20, 30, 40].map((limit) => [limit, String(limit)] as const);
const PRESETS: Array<[string, string, { refill: Refill; everyHours?: number }]> = [
  ['low', 'When it runs low', { refill: 'low' }],
  ['24', 'Every day', { refill: 'every', everyHours: 24 }],
  ['168', 'Every week', { refill: 'every', everyHours: 168 }],
  ['custom', 'Custom', { refill: 'every' }],
  ['never', 'Only when I ask', { refill: 'never' }],
];
const SCHEDULE_NOTES: Record<Refill, string> = {
  low: 'Adds to the end once half of it is watched or marked. Each search is a paid AI call.',
  every: 'New titles go first. Each search is a paid AI call, and it only runs when the list is opened.',
  never: 'Stays as it is until you ask for more.',
};

interface RailProps {
  lists: Handpicked;
  boxRef: Ref<HTMLTextAreaElement>;
  provider: Provider;
  model: string;
  modelFields: ReactNode;
  /** The AI is reached through an endpoint of the instance's, which has no web search or thinking level of its own. */
  customEndpoint: boolean;
}

export function HandpickedRail({ lists, boxRef, provider, model, modelFields, customEndpoint }: RailProps) {
  const { asked, options, settings, people, watched } = lists;
  const [open, setOpen] = useState('');
  const { engines, available } = useWebSearch();
  const group = (id: string) => ({ open: open === id, onOpen: (on: boolean) => setOpen(on ? id : '') });

  const chosen = people.filter((person) => asked.people.includes(person.id));
  const together = chosen.length > 1 && !asked.apart;
  const nouns = joined(KINDS.filter(([kind]) => asked.kinds.includes(kind)).map(([, label]) => label.toLowerCase()));
  const historyOf = (person: Person) => {
    const services = person.services.filter((service) => !service.animeOnly || asked.kinds.includes('anime'));
    const wanted = options.histories[person.id] ?? person.history;
    return { services, read: services.filter((service) => wanted.includes(service.id)) };
  };
  const historyText = (person: Person) => {
    const { services, read } = historyOf(person);
    return !options.useTaste ? 'Taste not used' : read.length === services.length && read.length > 1 ? 'All of them' : joined(read.map((service) => service.name));
  };
  const own = provider === 'openrouter' ? 'OpenRouter' : 'Google';
  const webChoices: Array<[string, string]> = [
    ['', 'Off'],
    ...engines.filter((engine) => available.includes(engine) || engine.id === options.web).map((engine): [string, string] => [engine.id, engine.name]),
    ...(customEndpoint && options.web !== 'provider' ? [] : [['provider', own] as [string, string]]),
  ];
  const webName = webChoices.find(([value]) => value === options.web)?.[1] ?? 'Off';
  const toggle = <T extends string>(all: readonly T[], held: T[], one: T): T[] => all.filter((value) => (value === one ? !held.includes(one) : held.includes(value)));

  return (
    <>
      <RequestBox
        ref={boxRef}
        label="What do you feel like watching?"
        value={asked.request}
        onChange={(request) => lists.ask({ request })}
        onSubmit={() => lists.ready && void lists.find()}
        placeholder="A mood, a memory or a movie you loved is enough"
        disabled={lists.view === 'finding'}
      >
        <div role="group" aria-label="What to look for" className="flex gap-1.5">
          {KINDS.map(([kind, label]) => {
            const next = toggle(KINDS.map(([one]) => one), asked.kinds, kind);
            return <Chip key={kind} on={asked.kinds.includes(kind)} onClick={() => next.length && lists.ask({ kinds: next })}>{label}</Chip>;
          })}
        </div>
      </RequestBox>

      <div className="mt-3">
        {people.length > 1 && (
          <OptionGroup icon={Users} title="Who it's for" value={joined(chosen.map((person) => person.name))} {...group('who')}>
            <div role="group" aria-label="Who it's for" className="flex flex-wrap gap-1.5">
              {people.map((person) => {
                const next = toggle(people.map(({ id }) => id), asked.people, person.id);
                return (
                  <Chip key={person.id} on={asked.people.includes(person.id)} onClick={() => next.length && lists.ask({ people: next })} className="pl-1.5">
                    <Face name={person.name} avatar={person.avatar} className="h-7 w-7 border-0 text-foreground" />{person.name}
                  </Chip>
                );
              })}
            </div>
            {chosen.length > 1 && (
              <Choices label={`With ${chosen.length} people`} value={asked.apart ? 'apart' : 'together'} options={[['together', 'One list for everyone'], ['apart', 'Their own list each']]} onChange={(how) => lists.ask({ apart: how === 'apart' })} />
            )}
            <Note>
              {chosen.length < 2 ? 'Pick more than one to watch together.'
                : asked.apart ? 'Same request, different titles. In the app everyone opens the same row and sees their own. Each person is a search of their own.'
                  : 'Leaves out anything one of them has seen, and looks for what suits everyone.'}
            </Note>
          </OptionGroup>
        )}

        <OptionGroup icon={History} title="Watch history" value={chosen.length > 1 ? `${chosen.length} people` : chosen[0] ? historyText(chosen[0]) : ''} {...group('history')}>
          {chosen.map((person) => {
            const count = watched[person.id];
            const { services, read } = historyOf(person);
            const total = count && asked.kinds.reduce((sum, kind) => sum + count[kind], 0);
            return (
              <div key={person.id}>
                <p className="mb-2 flex items-center gap-2 text-[13px] font-medium">
                  {people.length > 1 ? <><Face name={person.name} avatar={person.avatar} className="h-6 w-6 border-0" />{person.name}</> : 'Read my taste from'}
                  {total !== undefined && <span className="ml-auto font-normal text-muted-foreground">{total.toLocaleString()} watched {nouns}</span>}
                </p>
                <div role="group" aria-label={`Where ${person.name}'s taste is read from`} className="flex flex-wrap gap-1.5">
                  {services.map((service) => {
                    const on = read.includes(service);
                    // One that only shows for anime keeps its place while anime is off.
                    const hidden = (options.histories[person.id] ?? person.history).filter((id) => !services.some((one) => one.id === id));
                    const next = toggle(services.map((one) => one.id), read.map((one) => one.id), service.id);
                    return <Chip key={service.id} on={on} onClick={() => next.length && lists.setOptions({ histories: { ...options.histories, [person.id]: [...next, ...hidden] } })}>{service.name}</Chip>;
                  })}
                </div>
              </div>
            );
          })}
          <Toggle label="Skip what has been seen" detail={together ? 'By any of them, here or on a connected tracker' : 'On this server or any connected tracker'} on={options.skipSeen} onChange={(skipSeen) => lists.setOptions({ skipSeen })} />
          <Toggle label="Use taste" detail="Decides between titles that fit equally well" on={options.useTaste} onChange={(useTaste) => lists.setOptions({ useTaste })} />
          {options.useTaste && <Choices label="Series left unfinished" value={options.unfinished} options={UNFINISHED} onChange={(unfinished) => lists.setOptions({ unfinished })} />}
        </OptionGroup>

        <OptionGroup icon={Globe} title="Web search" value={webName} {...group('web')}>
          <Choices hidden label="Web search" value={options.web} options={webChoices} onChange={(web) => lists.setOptions({ web })} />
          <Note>
            {!options.web ? 'Turn it on when you want something from this year.'
              : options.web === 'provider' ? (provider === 'openrouter' ? 'OpenRouter searches the web itself and bills it on top of the model.' : 'Google searches the web itself. It needs a paid Gemini key.')
                : `Looks up new releases with ${webName} before picking.`}
          </Note>
        </OptionGroup>

        <OptionGroup icon={Cpu} title="AI model" value={model.split('/').pop() ?? ''} {...group('model')}>
          {modelFields}
          {!customEndpoint && (
            <>
              <Choices label="Thinking" value={options.thinking} options={THINKING} onChange={(thinking) => lists.setOptions({ thinking })} />
              <Note>More thinking costs more and takes longer.</Note>
            </>
          )}
        </OptionGroup>

        <OptionGroup icon={List} title="The list" value={`${settings.limit} titles`} {...group('list')}>
          <Choices label="Longest it can get" value={settings.limit} options={LIMITS} onChange={(limit) => lists.setSettings({ limit })} />
          <Choices label="How well known" value={options.renown} options={RENOWN} onChange={(renown) => lists.setOptions({ renown })} />
          <LowestScore key={lists.list?.id ?? ''} value={options.minScore} onChange={(minScore) => lists.setOptions({ minScore })} />
          <Toggle label="Show on home" detail="Off keeps it in the catalog list only" on={lists.home} onChange={lists.setHome} />
        </OptionGroup>

        <OptionGroup icon={Clock} title="Find new titles" value={scheduleText(settings)} {...group('schedule')}>
          <Schedule settings={settings} onChange={lists.setSettings} />
        </OptionGroup>
      </div>
    </>
  );
}

const SCORES = [['auto', 'Auto'], ['any', 'Any'], ['set', 'At least']] as const;
const SCORE_NOTES = {
  auto: 'At least 5.5 when you ask for well rated titles, otherwise any score.',
  any: 'Low scores can get in, even when you ask for well rated titles.',
  set: 'From IMDb. Titles nobody has rated yet can still get in.',
};

function LowestScore({ value, onChange }: { value: number | null; onChange: (score: number | null) => void }) {
  const [typed, setTyped] = useState(value ? String(value) : '6');
  const mode = value === null ? 'auto' : value ? 'set' : 'any';
  const scoreOf = (text: string) => (Number(text) >= 1 && Number(text) <= 10 ? Number(text) : null);
  return (
    <>
      <Choices label="Lowest audience score" value={mode} options={SCORES} onChange={(next) => onChange(next === 'auto' ? null : next === 'any' ? 0 : scoreOf(typed) ?? 6)} />
      {mode === 'set' && (
        <div>
          <div className="flex items-center gap-2">
            <Input type="number" inputMode="decimal" min={1} max={10} step={0.1} value={typed} onChange={(event) => { setTyped(event.target.value); const score = scoreOf(event.target.value); if (score) onChange(score); }} aria-label="Lowest score" aria-invalid={!scoreOf(typed)} className="h-10 w-20" />
            <span className="text-sm">out of 10</span>
          </div>
          {!scoreOf(typed) && <p role="alert" className="mt-2 text-[13px] text-red-500 dark:text-red-300">Choose a score between 1 and 10.</p>}
        </div>
      )}
      <Note>{SCORE_NOTES[mode]}</Note>
    </>
  );
}

const UNITS = [['hours', 'hours'], ['days', 'days']] as const;
const MAX_HOURS = 365 * 24;

function Schedule({ settings, onChange }: { settings: Handpicked['settings']; onChange: Handpicked['setSettings'] }) {
  const saved = settings.refill !== 'every' ? settings.refill : PRESETS.some(([value]) => value === String(settings.everyHours)) ? String(settings.everyHours) : 'custom';
  const [custom, setCustom] = useState(saved === 'custom');
  const [unit, setUnit] = useState<'hours' | 'days'>(settings.everyHours % 24 ? 'hours' : 'days');
  const [amount, setAmount] = useState(String(settings.everyHours % 24 ? settings.everyHours : settings.everyHours / 24));
  const hoursOf = (typed: string, per: string) => {
    const hours = Number(typed) * (per === 'days' ? 24 : 1);
    return Number.isInteger(hours) && hours >= 1 && hours <= MAX_HOURS ? hours : null;
  };
  const pick = (typed: string, per: 'hours' | 'days') => {
    setAmount(typed);
    setUnit(per);
    const everyHours = hoursOf(typed, per);
    if (everyHours) onChange({ refill: 'every', everyHours });
  };
  return (
    <>
      <Choices
        hidden
        label="Find new titles"
        value={custom ? 'custom' : saved}
        options={PRESETS.map(([value, label]) => [value, label] as const)}
        onChange={(value) => {
          setCustom(value === 'custom');
          if (value === 'custom') pick(amount, unit);
          else onChange(PRESETS.find(([preset]) => preset === value)![2]);
        }}
      />
      {custom && (
        <div>
          <div className="flex items-center gap-2">
            <span className="text-sm">Every</span>
            <Input type="number" inputMode="numeric" min={1} step={1} value={amount} onChange={(event) => pick(event.target.value, unit)} aria-label="How often" aria-invalid={!hoursOf(amount, unit)} className="h-10 w-20" />
            <Choices hidden label="Hours or days" value={unit} options={UNITS} onChange={(per) => pick(amount, per)} />
          </div>
          {!hoursOf(amount, unit) && <p role="alert" className="mt-2 text-[13px] text-red-500 dark:text-red-300">Choose something between 1 hour and 365 days.</p>}
        </div>
      )}
      <Note>{SCHEDULE_NOTES[settings.refill]}</Note>
    </>
  );
}

/** What a search took last time with the same model, times the searches this one is. */
function estimate(lists: Handpicked, provider: Provider, model: string): string {
  const { asked, list, others } = lists;
  const searches = asked.apart && asked.people.length > 1 ? asked.people.length : 1;
  const last = [list, ...(others?.lists ?? [])].find((one) => one && one.seconds > 0 && one.provider === provider && one.model === model);
  if (!last) return searches > 1 ? `${searches} searches, one for each person` : 'Usually takes under a minute';
  const cents = Math.round(last.cost * searches * 100);
  const cost = !last.cost ? '' : cents < 1 ? 'Under a cent, ' : `About ${cents} ${cents === 1 ? 'cent' : 'cents'}, `;
  const text = `${cost}around ${Math.max(5, Math.round((last.seconds * searches) / 5) * 5)} seconds`;
  return text[0].toUpperCase() + text.slice(1);
}

const NOTES: Record<ChangeNote, string> = {
  next: 'Saved, used the next time it searches',
  page: 'Save your configuration to keep this',
  saved: 'Saved',
};

export function HandpickedAction({ lists, provider, model }: { lists: Handpicked; provider: Provider; model: string }) {
  const finding = lists.view === 'finding';
  const { edited, note } = lists;
  return (
    <div className="space-y-2.5">
      {/* Its line is kept while a list is open, so nothing moves when it says something. */}
      {lists.list && !finding && <p role="status" className="flex min-h-5 items-center justify-center gap-1.5 text-[13px] font-medium">{edited ? <>This list stays as it is.<button type="button" onClick={() => void lists.find(undefined, true)} className="-my-3 min-h-11 px-1 underline underline-offset-4 hover:no-underline">Replace it instead</button></> : note && <>{note !== 'page' && <Check className="h-3.5 w-3.5 text-green-500" aria-hidden="true" />}{NOTES[note]}</>}</p>}
      {lists.error && lists.view === 'start' && <Problem text={lists.error} />}
      {lists.opening ? <MainButton busy disabled onClick={() => undefined}>Opening</MainButton> : finding
        ? <MainButton quiet icon={X} onClick={lists.cancel}>Cancel</MainButton>
        : <MainButton disabled={!lists.ready} onClick={() => void lists.find()}>{edited ? 'Make a new list' : lists.list ? 'Find again' : 'Find titles'}</MainButton>}
      <p className="text-center text-[13px] text-muted-foreground">{lists.opening ? '\u00a0' : finding ? 'You can close this, the list will be waiting here' : estimate(lists, provider, model)}</p>
    </div>
  );
}
