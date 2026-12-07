// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Copy, Eye, EyeOff, Loader2, RefreshCw, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/settings/Segmented';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { NotificationEvent, NotificationKind, NotificationLink } from '@/contexts/config';
import { useLinkTest, type TestResult } from '@/hooks/useNotificationLinks';
import type { HouseholdPerson } from '@/lib/cardAccounts';
import {
  EVENT_GROUPS, EVENT_HINTS, EVENT_LABELS, SAMPLE_BODY, SIGNATURE_CHECK,
  defaultName, eventsOf, homeAssistantParts, homeAssistantUrl, isDiscordWebhook, isHomeAssistantWebhook,
  lightsAutomation, newSigningSecret, newWebhookId, phoneAutomation, problemOf, validDevice, withKind,
} from '@/lib/notifications';
import { ago } from '@/lib/watchTracking';
import { cn } from '@/lib/utils';
import { KindIcon } from './KindIcon';
import { StatusLine } from './StatusLine';

const KINDS: Array<{ kind: NotificationKind; title: string; hint: string }> = [
  { kind: 'discord', title: 'Discord', hint: 'A card in a channel' },
  { kind: 'homeassistant', title: 'Home Assistant', hint: 'Lights, speakers, your phone' },
  { kind: 'json', title: 'Any app', hint: 'Plain JSON, signed' },
  { kind: 'voicemonkey', title: 'Alexa', hint: 'Through Voice Monkey' },
];

const VOICE_MONKEY_TOKENS = 'https://app.voicemonkey.io/tokens';

function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="space-y-0.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function Chip({ on, disabled, title, onClick, children }: { on: boolean; disabled?: boolean; title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        on ? 'border-muted-foreground/35 bg-accent text-foreground' : 'border-dashed text-muted-foreground hover:border-muted-foreground/40 hover:text-foreground',
        disabled && 'cursor-not-allowed opacity-40 hover:border-border hover:text-muted-foreground',
      )}
    >
      {on ? <Check className="h-3 w-3" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

function Hint({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return <p className={cn('text-xs leading-relaxed', tone === 'error' ? 'text-red-300' : 'text-muted-foreground')}>{children}</p>;
}

function copyText(text: string, what: string) {
  void navigator.clipboard.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error('Could not copy'));
}

/** A code sample folded under its title; one meant to be pasted somewhere has Copy beside the title, folded or not. */
function CodeSample({ title, code, copy }: { title: string; code: string; copy?: string }) {
  return (
    <details className="group rounded-lg border bg-background/40">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 pl-3 pr-1 text-xs font-medium text-foreground/80 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        <span className="min-w-0 flex-1 py-1">{title}</span>
        {copy ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
            onClick={(click) => { click.preventDefault(); copyText(code, copy); }}
          >
            <Copy className="h-3.5 w-3.5" /> Copy
          </Button>
        ) : null}
      </summary>
      <pre className={cn('overflow-x-auto whitespace-pre border-t px-3 py-2.5 font-mono text-[11px] leading-relaxed text-foreground/80', !copy && 'max-h-72 overflow-y-auto')}>{code}</pre>
    </details>
  );
}

/** Numbered steps for setting something up on the other side. */
function SetupSteps({ steps }: { steps: Array<{ title: ReactNode; body?: ReactNode }> }) {
  return (
    <ol className="space-y-2.5">
      {steps.map((step, index) => (
        <li key={index} className="flex gap-2.5">
          <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-muted-foreground/30 bg-card text-[11px] font-semibold" aria-hidden="true">{index + 1}</span>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm leading-5 text-foreground/75">{step.title}</p>
            {step.body}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Path({ children }: { children: ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-muted/60 px-1 py-px font-mono text-[12px] text-foreground">{children}</code>;
}

function SecretInput({ id, value, onChange, placeholder, invalid }: { id: string; value: string; onChange: (value: string) => void; placeholder?: string; invalid?: boolean }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input
        id={id}
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        className={cn('pr-10 font-mono text-xs', invalid && 'border-red-400/60')}
      />
      <button
        type="button"
        onClick={() => setShown((was) => !was)}
        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-muted-foreground hover:bg-white/[0.06] hover:text-foreground"
        aria-label={shown ? 'Hide' : 'Show'}
      >
        {shown ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function testLine(result: TestResult | null, sending: boolean) {
  if (sending) return <StatusLine tone="idle" text="Sending a test…" />;
  if (!result) return <span className="text-xs text-muted-foreground">Sends a sample: Frasier, season 2 episode 5.</span>;
  if (result.ok) {
    return <StatusLine tone="ok" text="Delivered" detail={[result.event ? EVENT_LABELS[result.event] : null, result.code ? `answered ${result.code}` : null, ago(result.at)].filter(Boolean).join(', ')} />;
  }
  return <StatusLine tone="fail" text="Not delivered" detail={result.detail} />;
}

export interface LinkEditorProps {
  open: boolean;
  link: NotificationLink | null;
  isNew: boolean;
  people: HouseholdPerson[];
  episodesOffered: boolean;
  onClose: () => void;
  onSave: (link: NotificationLink) => void;
  onRemove: (id: string) => void;
}

/** Adds or changes one link: where it goes, who it is for, what it sends, with a test before it is kept. */
export function LinkEditor({ open, link, isNew, people, episodesOffered, onClose, onSave, onRemove }: LinkEditorProps) {
  const [draft, setDraft] = useState<NotificationLink | null>(link);
  const [checked, setChecked] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [sending, setSending] = useState<NotificationEvent | 'any' | null>(null);
  const [result, setResult] = useState<TestResult | null>(null);
  const [webhookId, setWebhookId] = useState('');
  const [haAddress, setHaAddress] = useState('');
  const test = useLinkTest();

  useEffect(() => {
    if (!open) return;
    setDraft(link);
    setChecked(false);
    setResult(null);
    setSending(null);
    const parts = homeAssistantParts(link?.url);
    setWebhookId(parts.id ?? newWebhookId());
    setHaAddress(link?.kind === 'homeassistant' ? (parts.cloud ? link.url ?? '' : parts.base) : '');
  }, [open, link]);

  const problem = draft ? problemOf(draft) : null;
  const events = useMemo(() => (draft ? eventsOf(draft) : []), [draft]);
  if (!draft) return null;

  const update = (patch: Partial<NotificationLink>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
    setResult(null);
  };
  const updateVoiceMonkey = (patch: Partial<NonNullable<NotificationLink['voiceMonkey']>>) => {
    setDraft((prev) => (prev ? { ...prev, voiceMonkey: { token: '', mode: 'trigger', ...prev.voiceMonkey, ...patch } } : prev));
    setResult(null);
  };

  const everyone = draft.people.length === 0;
  const togglePerson = (key: string) => {
    const picked = everyone ? [] : draft.people;
    const next = picked.includes(key) ? picked.filter((entry) => entry !== key) : [...picked, key];
    update({ people: next.length === people.length ? [] : next });
  };
  const toggleEvent = (event: NotificationEvent) => {
    update({ events: draft.events.includes(event) ? draft.events.filter((entry) => entry !== event) : [...draft.events, event] });
  };

  const sendTest = async (event?: NotificationEvent) => {
    setChecked(true);
    if (problem) return;
    setSending(event ?? 'any');
    setResult(await test(draft, event));
    setSending(null);
  };

  const noEvents = events.length === 0;
  const blocking = problem ?? (noEvents ? 'Pick at least one event' : null);
  const save = () => {
    setChecked(true);
    if (blocking) return;
    onSave({ ...draft, name: draft.name.trim() || defaultName(draft) });
  };

  const vm = draft.voiceMonkey;
  const triggerMode = draft.kind === 'voicemonkey' && vm?.mode !== 'announce';
  const discordInJson = draft.kind === 'json' && isDiscordWebhook(draft.url);
  const homeAssistantInJson = draft.kind === 'json' && isHomeAssistantWebhook(draft.url);
  const ha = homeAssistantParts(draft.url);
  const switchKind = (kind: NotificationKind) => {
    const next = withKind(draft, kind);
    setDraft(next);
    setResult(null);
    setChecked(false);
    if (kind === 'homeassistant') {
      const parts = homeAssistantParts(next.url);
      if (parts.id) setWebhookId(parts.id);
      setHaAddress(parts.cloud ? next.url ?? '' : parts.id ? parts.base : '');
      if (next.url && !parts.cloud && !parts.id) update({ url: '' });
    }
  };
  const setHomeAssistant = (value: string) => {
    setHaAddress(value);
    const trimmed = value.trim();
    const parts = homeAssistantParts(trimmed);
    if (parts.cloud || parts.id) {
      if (parts.id) setWebhookId(parts.id);
      update({ url: trimmed });
    } else {
      update({ url: trimmed ? homeAssistantUrl(trimmed, webhookId) : '' });
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent className="sm:max-w-2xl lg:max-h-[90vh] lg:max-w-3xl" onOpenAutoFocus={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{isNew ? 'Add a link' : `Edit ${draft.name || defaultName(draft)}`}</DialogTitle>
            <DialogDescription>Choose where it goes, who it is for and what it sends.</DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            <Section title="Send to">
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Send to">
                {KINDS.map((entry) => {
                  const picked = draft.kind === entry.kind;
                  return (
                    <button
                      key={entry.kind}
                      type="button"
                      role="radio"
                      aria-checked={picked}
                      onClick={() => switchKind(entry.kind)}
                      className={cn(
                        'flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:gap-3',
                        picked ? 'border-muted-foreground/40 bg-accent' : 'bg-card/60 hover:bg-white/[0.03]',
                      )}
                    >
                      <KindIcon kind={entry.kind} />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{entry.title}</span>
                        <span className="block text-xs text-muted-foreground sm:truncate">{entry.hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3.5 rounded-xl border bg-muted/15 p-3.5 sm:p-4">
                {draft.kind === 'discord' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="link-url">Webhook link</Label>
                    <SecretInput
                      id="link-url"
                      value={draft.url ?? ''}
                      onChange={(url) => update({ url })}
                      placeholder="https://discord.com/api/webhooks/…"
                      invalid={checked && Boolean(problem)}
                    />
                    {checked && problem ? <Hint tone="error">{problem}. It starts with https://discord.com/api/webhooks/.</Hint> : (
                      <Hint>In Discord, open the channel's settings, then Integrations, Webhooks, New Webhook, and Copy Webhook URL.</Hint>
                    )}
                  </div>
                ) : null}

                {draft.kind === 'homeassistant' ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="ha-address">Home Assistant address</Label>
                      <Input
                        id="ha-address"
                        value={haAddress}
                        onChange={(change) => setHomeAssistant(change.target.value)}
                        placeholder="https://homeassistant.example.com"
                        className={cn('font-mono text-xs', checked && problem && 'border-red-400/60')}
                        spellCheck={false}
                        autoComplete="off"
                      />
                      {checked && problem ? (
                        <Hint tone="error">Add the address you open Home Assistant at, or paste a Nabu Casa webhook address.</Hint>
                      ) : (
                        <Hint>
                          The address you open Home Assistant at, such as your Nabu Casa remote address or your own domain.
                          A Nabu Casa webhook address, or a full one ending in /api/webhook/…, works pasted as it is.
                        </Hint>
                      )}
                    </div>
                    {ha.cloud ? (
                      <Hint>A Nabu Casa address carries its own webhook ID; use the automation that address belongs to.</Hint>
                    ) : (
                      <div className="space-y-1.5">
                        <Label htmlFor="ha-id">Webhook ID</Label>
                        <div className="flex items-center gap-2">
                          <Input id="ha-id" readOnly value={webhookId} className="h-9 min-w-0 flex-1 font-mono text-xs" />
                          <Button type="button" variant="outline" size="sm" className="h-9 w-9 shrink-0 p-0" aria-label="Copy the webhook ID" onClick={() => copyText(webhookId, 'Webhook ID')}>
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9 shrink-0 gap-1.5"
                            onClick={() => {
                              const id = newWebhookId();
                              setWebhookId(id);
                              if (haAddress.trim() && !ha.cloud) update({ url: homeAssistantUrl(homeAssistantParts(haAddress).id ? homeAssistantParts(haAddress).base : haAddress, id) });
                            }}
                          >
                            <RefreshCw className="h-3.5 w-3.5" /> New
                          </Button>
                        </div>
                        <Hint>Hard to guess on purpose: anyone who has it can set off the automation. The automations below already use it.</Hint>
                      </div>
                    )}
                    <div className="space-y-3 border-t pt-3.5">
                      <h4 className="text-sm font-semibold">Then, in Home Assistant</h4>
                      <SetupSteps
                        steps={[
                          { title: <>Go to <Path>Settings › Automations &amp; scenes</Path> and pick <Path>Create automation › Create new automation</Path>.</> },
                          {
                            title: <>Open the <Path>⋮</Path> menu at the top right, pick <Path>Edit in YAML</Path>, and replace what is there with one of these.</>,
                            body: (
                              <div className="space-y-2">
                                <CodeSample title="Lights: dim while playing, brighten on pause or stop" code={lightsAutomation(ha.id ?? webhookId)} copy="Automation" />
                                <CodeSample title="Phone: a notification for each event" code={phoneAutomation(ha.id ?? webhookId)} copy="Automation" />
                              </div>
                            ),
                          },
                          { title: <>Change <Code>light.living_room</Code> or <Code>notify.mobile_app_your_phone</Code> to yours, then <Path>Save</Path>.</> },
                          { title: <>Send a test below, then open the automation's <Path>Traces</Path> to see what arrived.</> },
                        ]}
                      />
                      <CodeSample title="What it receives" code={SAMPLE_BODY} />
                      <Hint>
                        Keep local_only: false, so the automation takes messages from outside your home network. Apple Home and Google Home
                        devices work too, through Home Assistant's HomeKit and Google Assistant integrations.
                      </Hint>
                    </div>
                  </>
                ) : null}

                {draft.kind === 'voicemonkey' ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="vm-token">Voice Monkey token</Label>
                      <SecretInput
                        id="vm-token"
                        value={vm?.token ?? ''}
                        onChange={(token) => updateVoiceMonkey({ token: token.trim() })}
                        placeholder="Paste the token"
                        invalid={checked && problem === 'Paste your Voice Monkey token'}
                      />
                      <Hint>
                        Alexa takes these through the Voice Monkey skill. Make a token at{' '}
                        <a href={VOICE_MONKEY_TOKENS} target="_blank" rel="noreferrer" className="font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline">app.voicemonkey.io</a>.
                      </Hint>
                    </div>
                    <Segmented<'trigger' | 'announce'>
                      label="What Alexa does"
                      value={vm?.mode === 'announce' ? 'announce' : 'trigger'}
                      options={[['trigger', 'Start routines'], ['announce', 'Say it out loud']] as const}
                      onChange={(mode) => updateVoiceMonkey({ mode })}
                    />
                    {triggerMode ? (
                      <div className="space-y-2">
                        {([
                          ['startDevice', 'When a play starts or resumes', 'started'],
                          ['stopDevice', 'When it pauses, stops or finishes', 'paused'],
                        ] as const).map(([field, label, event]) => (
                          <div key={field} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1.5 sm:grid-cols-[1fr_13rem_auto]">
                            <Label htmlFor={`vm-${field}`} className="col-span-2 text-sm font-normal text-foreground/90 sm:col-span-1">{label}</Label>
                            <Input
                              id={`vm-${field}`}
                              value={vm?.[field] ?? ''}
                              onChange={(change) => updateVoiceMonkey({ [field]: change.target.value })}
                              placeholder="Trigger device ID"
                              className="h-9 font-mono text-xs"
                              spellCheck={false}
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-9"
                              disabled={!validDevice(vm?.[field]) || Boolean(problem) || sending !== null}
                              onClick={() => void sendTest(event)}
                            >
                              {sending === event ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Test'}
                            </Button>
                          </div>
                        ))}
                        <Hint>
                          Each is a Routine Trigger device you make in Voice Monkey. In the Alexa app, start a routine from it:
                          dim the lights when a film starts, bring them back when it stops. Leave one empty to skip it.
                        </Hint>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <Label htmlFor="vm-speaker">Speaker</Label>
                        <Input
                          id="vm-speaker"
                          value={vm?.speaker ?? ''}
                          onChange={(change) => updateVoiceMonkey({ speaker: change.target.value })}
                          placeholder="Speaker device ID"
                          className="font-mono text-xs"
                          spellCheck={false}
                        />
                        <Hint>The Echo to talk on, by its ID on Voice Monkey's Devices page. It says, for example, “Alex finished Frasier, season 2 episode 5.”</Hint>
                      </div>
                    )}
                    <Hint>Voice Monkey's free plan covers 200 Alexa actions a month.</Hint>
                  </>
                ) : null}

                {draft.kind === 'json' ? (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="link-url">Address</Label>
                      <Input
                        id="link-url"
                        value={draft.url ?? ''}
                        onChange={(change) => update({ url: change.target.value })}
                        placeholder="https://"
                        className={cn('font-mono text-xs', checked && problem === 'Paste the address to send to' && 'border-red-400/60')}
                        spellCheck={false}
                        autoComplete="off"
                      />
                      {homeAssistantInJson ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
                          This is a Home Assistant webhook.
                          <button type="button" className="font-medium underline underline-offset-2" onClick={() => switchKind('homeassistant')}>
                            Use the Home Assistant option for its setup help
                          </button>
                        </div>
                      ) : discordInJson ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
                          This is a Discord webhook.
                          <button type="button" className="font-medium underline underline-offset-2" onClick={() => setDraft((prev) => (prev ? { ...withKind(prev, 'discord'), url: prev.url } : prev))}>
                            Send it as a Discord card instead
                          </button>
                        </div>
                      ) : checked && problem === 'Paste the address to send to' ? (
                        <Hint tone="error">Paste an address starting with https:// or http://.</Hint>
                      ) : (
                        <Hint>Each event arrives as a POST with a JSON body. A Home Assistant webhook trigger link works as it is.</Hint>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="link-secret">Signing secret</Label>
                      <div className="flex items-center gap-2">
                        <Input id="link-secret" readOnly value={draft.secret ?? ''} className="h-9 min-w-0 flex-1 font-mono text-xs" />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-9 w-9 shrink-0 p-0"
                          aria-label="Copy the signing secret"
                          onClick={() => {
                            void navigator.clipboard.writeText(draft.secret ?? '').then(() => toast.success('Signing secret copied'), () => toast.error('Could not copy'));
                          }}
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button type="button" variant="outline" size="sm" className="h-9 shrink-0 gap-1.5" onClick={() => update({ secret: newSigningSecret() })}>
                          <RefreshCw className="h-3.5 w-3.5" /> New
                        </Button>
                      </div>
                      <Hint>Every message carries an X-AIOM-Signature header made with this, so your app can tell it came from here.</Hint>
                    </div>
                    <div className="space-y-2">
                      <CodeSample title="What it receives" code={SAMPLE_BODY} />
                      <CodeSample title="Checking the signature in Node.js" code={SIGNATURE_CHECK} copy="Code" />
                    </div>
                  </>
                ) : null}
              </div>
            </Section>

            <div className="space-y-1.5">
              <Label htmlFor="link-name">Name</Label>
              <Input id="link-name" value={draft.name} maxLength={60} onChange={(change) => update({ name: change.target.value })} placeholder={defaultName(draft)} />
            </div>

            <Section title="For" hint="Whose plays and marks it sends. New episodes follow the shows each person follows.">
              {people.length <= 1 ? (
                <p className="text-sm text-muted-foreground">
                  {people[0]?.name ?? 'You'}, the only person here. Add people under People to send for just some of them.
                </p>
              ) : (
              <div className="flex flex-wrap gap-1.5">
                <Chip on={everyone} onClick={() => update({ people: [] })}>Everyone</Chip>
                {people.map((person) => (
                  <Chip key={person.key} on={!everyone && draft.people.includes(person.key)} onClick={() => togglePerson(person.key)}>
                    {person.avatar ? (
                      <img src={person.avatar} alt="" className="h-4 w-4 rounded-full object-cover" />
                    ) : (
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[9px] font-semibold uppercase" aria-hidden="true">{person.name.slice(0, 1)}</span>
                    )}
                    {person.name}
                  </Chip>
                ))}
              </div>
              )}
            </Section>

            {triggerMode ? null : (
              <Section title="When" hint="Pick what it sends. Point at one to see what sets it off.">
                <div className="space-y-3">
                  {EVENT_GROUPS.map((group) => (
                    <div key={group.title} className="space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">{group.title}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {group.events.map((event) => {
                          const unavailable = event === 'episode' && !episodesOffered;
                          return (
                            <Chip
                              key={event}
                              on={draft.events.includes(event) && !unavailable}
                              disabled={unavailable}
                              title={unavailable ? 'New episodes come from the Jellyfin calendar, which this server does not run' : EVENT_HINTS[event]}
                              onClick={() => toggleEvent(event)}
                            >
                              {EVENT_LABELS[event]}
                            </Chip>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {checked && noEvents ? <Hint tone="error">Pick at least one event.</Hint> : null}
                </div>
              </Section>
            )}

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2.5">
              <Button type="button" variant="outline" size="sm" className="h-8 gap-1.5" disabled={sending !== null || noEvents} onClick={() => void sendTest()}>
                {sending === 'any' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send test
              </Button>
              <div className="min-w-0 flex-1">{checked && problem && !result ? <StatusLine tone="warn" text="Not ready" detail={problem} /> : testLine(result, sending === 'any')}</div>
            </div>
          </div>

          <DialogFooter className="sticky -bottom-4 z-10 -mx-4 -mb-4 flex-row items-center justify-between gap-2 border-t border-white/[0.06] bg-card/95 px-4 py-3 backdrop-blur-xl sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:space-x-0 sm:px-6 sm:py-4">
            {isNew ? <span /> : (
              <Button type="button" variant="ghost" className="gap-1.5 px-2.5 text-red-300 hover:bg-red-500/10 hover:text-red-200 sm:px-4" onClick={() => setConfirmRemove(true)}>
                <Trash2 className="h-4 w-4" /> Remove
              </Button>
            )}
            <div className="flex items-center justify-end gap-2">
              {checked && blocking ? <span className="mr-1 hidden text-xs text-amber-200 md:inline">{blocking}</span> : null}
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
              <Button type="button" onClick={save}>{isNew ? 'Add link' : 'Done'}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        isOpen={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => onRemove(draft.id)}
        title={`Remove ${draft.name || defaultName(draft)}?`}
        description="Nothing more is sent to it once you save."
        confirmText="Remove"
        variant="destructive"
      />
    </>
  );
}
