// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useMemo, useState } from 'react';
import { Copy, Loader2, MoreHorizontal, Pencil, Plus, Send, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Callout } from '@/components/settings/Callout';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { KindIcon } from '@/components/notifications/KindIcon';
import { LinkEditor } from '@/components/notifications/LinkEditor';
import { StatusLine } from '@/components/notifications/StatusLine';
import { useConfig } from '@/contexts/ConfigContext';
import { useSave } from '@/contexts/SaveContext';
import type { NotificationKind, NotificationLink } from '@/contexts/config';
import { useJellyfinServer } from '@/hooks/useJellyfinServer';
import { useLinkTest, useNotificationStatus, type LinkStatus, type TestResult } from '@/hooks/useNotificationLinks';
import { householdPeople, type HouseholdPerson } from '@/lib/cardAccounts';
import { EVENT_LABELS, KIND_LABELS, defaultName, destinationOf, eventsOf, newLink, newLinkId, problemOf } from '@/lib/notifications';
import { navigateToSettingsSection } from '@/lib/settingsRoute';
import { ago } from '@/lib/watchTracking';
import { cn } from '@/lib/utils';

const STARTERS: Array<{ kind: NotificationKind; title: string; text: string }> = [
  { kind: 'discord', title: 'Discord', text: 'Post a card in a channel when someone finishes a film or a new episode is out.' },
  { kind: 'homeassistant', title: 'Home Assistant', text: 'Dim the lights when a film starts, or ping your phone. Apple Home and Google Home devices work through it.' },
  { kind: 'json', title: 'Any app', text: 'n8n, Node-RED or your own script gets every event as signed JSON.' },
  { kind: 'voicemonkey', title: 'Alexa', text: 'For an Echo without a hub: start routines or hear it said, through Voice Monkey.' },
];

const same = (a: NotificationLink | undefined, b: NotificationLink | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function Pill({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium', muted ? 'border-dashed text-muted-foreground' : 'border-muted-foreground/25 bg-accent/60 text-foreground/90')}>
      {children}
    </span>
  );
}

function peopleOf(link: NotificationLink, people: HouseholdPerson[]): string[] {
  if (!link.people.length) return [people.length > 1 ? 'Everyone' : people[0]?.name ?? 'You'];
  const names = link.people.map((key) => people.find((person) => person.key === key)?.name).filter((name): name is string => Boolean(name));
  return names.length ? names : ['Nobody here now'];
}

function LinkStatusLine({ link, saved, status, test, linksOffered }: {
  link: NotificationLink;
  saved: NotificationLink | undefined;
  status: LinkStatus | undefined;
  test: TestResult | undefined;
  linksOffered: boolean;
}) {
  const problem = problemOf(link);
  if (problem) return <StatusLine tone="warn" text="Needs attention" detail={problem} />;
  if (!saved) return <StatusLine tone="warn" text="Not saved yet" detail="Save to start sending" />;
  if (!same(link, saved)) return <StatusLine tone="warn" text="Changed" detail="Save to send with these changes" />;
  if (!linksOffered) return <StatusLine tone="idle" text="Not sending" detail="Turned off on this server" />;
  if (!link.enabled) return <StatusLine tone="idle" text="Off" />;
  if (test && (!status || test.at > status.at)) {
    return test.ok
      ? <StatusLine tone="ok" text="Test delivered" detail={ago(test.at)} />
      : <StatusLine tone="fail" text="Test not delivered" detail={test.detail} />;
  }
  if (!status) return <StatusLine tone="idle" text="Waiting for something to send" />;
  if (status.droppedAt && Date.now() - status.droppedAt < 60 * 60 * 1000) {
    return <StatusLine tone="warn" text="Some messages left out" detail={`more than it may send in a minute, ${ago(status.droppedAt)}`} />;
  }
  if (status.ok) return <StatusLine tone="ok" text="Delivered" detail={`${EVENT_LABELS[status.event] ?? 'Message'}, ${ago(status.at)}`} />;
  const since = status.lastOkAt ? `last delivered ${ago(status.lastOkAt)}` : null;
  const tries = status.tries > 1 ? `gave up after ${status.tries} tries` : null;
  return <StatusLine tone="fail" text={status.detail ?? 'Not delivered'} detail={[tries, ago(status.at), since].filter(Boolean).join(', ')} />;
}

/** Discord, Alexa and any JSON receiver told what is watched, marked and newly out. */
export function NotificationsSettings() {
  const { config, setConfig, auth } = useConfig();
  const { persistedConfig } = useSave();
  const server = useJellyfinServer();
  const links = useMemo(() => config.notificationLinks ?? [], [config.notificationLinks]);
  const savedLinks = persistedConfig?.notificationLinks ?? [];
  const people = useMemo(() => householdPeople(config, auth.userUUID ?? ''), [config, auth.userUUID]);
  const status = useNotificationStatus(savedLinks.map((link) => link.id), persistedConfig);
  const test = useLinkTest();

  const [editing, setEditing] = useState<{ link: NotificationLink; isNew: boolean } | null>(null);
  const [removing, setRemoving] = useState<NotificationLink | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});

  const max = server.notificationLinksMax;
  const full = links.length >= max;

  const write = (next: NotificationLink[]) => setConfig((prev) => ({ ...prev, notificationLinks: next }));
  const open = (kind: NotificationKind = 'discord') => {
    if (full) return;
    setEditing({ link: newLink(kind), isNew: true });
  };
  const saveLink = (link: NotificationLink) => {
    const exists = links.some((entry) => entry.id === link.id);
    write(exists ? links.map((entry) => (entry.id === link.id ? link : entry)) : [...links, link]);
    setEditing(null);
    toast.success(exists ? `${link.name} changed. Save to keep it.` : `${link.name} added. Save to start sending.`);
  };
  const removeLink = (id: string) => {
    write(links.filter((entry) => entry.id !== id));
    setEditing(null);
  };
  const duplicate = (link: NotificationLink) => {
    if (full) return;
    write([...links, { ...link, id: newLinkId(), name: `${link.name} copy`.slice(0, 60), createdAt: Date.now() }]);
  };
  const runTest = async (link: NotificationLink) => {
    setTesting(link.id);
    const result = await test(link);
    setTesting(null);
    setTests((prev) => ({ ...prev, [link.id]: result }));
    if (result.ok) toast.success(`Test sent to ${link.name}`);
    else toast.error(`${link.name}: ${result.detail ?? 'not delivered'}`);
  };

  return (
    <div className="space-y-8 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold">Notifications</h2>
          <p className="text-muted-foreground mt-1">Send what happens here to Discord, Home Assistant or your own apps.</p>
        </div>
        {links.length ? (
          <Button variant="outline" size="sm" className="gap-1.5" disabled={full} onClick={() => open()} title={full ? `Up to ${max} links` : undefined}>
            <Plus className="h-4 w-4" /> Add a link
          </Button>
        ) : null}
      </div>

      {!server.notificationLinks && server.loaded ? (
        <Callout variant="warn">This server has notification links turned off, so nothing is sent to them for now.</Callout>
      ) : null}

      {links.length === 0 ? (
        <div id="notification-links" className="overflow-hidden rounded-xl border bg-card">
          <div className="border-b px-5 py-4">
            <p className="font-medium">Nothing is sent anywhere yet</p>
            <p className="mt-0.5 text-sm text-muted-foreground">Pick where the first link goes. You can add up to {max}.</p>
          </div>
          <div className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
            {STARTERS.map((starter) => (
              <button
                key={starter.kind}
                type="button"
                onClick={() => open(starter.kind)}
                className="group flex flex-col items-start gap-3 bg-card p-5 text-left transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
              >
                <KindIcon kind={starter.kind} size="lg" />
                <span className="space-y-1">
                  <span className="block font-medium">{starter.title}</span>
                  <span className="block text-sm leading-relaxed text-muted-foreground">{starter.text}</span>
                </span>
                <span className="mt-auto inline-flex items-center gap-1 text-xs font-medium text-foreground/70 group-hover:text-foreground">
                  <Plus className="h-3.5 w-3.5" /> Set up
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <ul id="notification-links" className="divide-y overflow-hidden rounded-xl border bg-card">
            {links.map((link, index) => {
              const saved = savedLinks.find((entry) => entry.id === link.id);
              const events = eventsOf(link);
              const over = index >= max;
              return (
                <li key={link.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:gap-4">
                  <button
                    type="button"
                    onClick={() => setEditing({ link, isNew: false })}
                    className={cn('flex min-w-0 flex-1 items-start gap-3.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', !link.enabled && 'opacity-60')}
                  >
                    <KindIcon kind={link.kind} />
                    <span className="min-w-0 flex-1 space-y-2">
                      <span className="block">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="truncate font-medium">{link.name || defaultName(link)}</span>
                          <span className="rounded-md border px-1.5 py-px text-[11px] font-medium text-muted-foreground">{KIND_LABELS[link.kind]}</span>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">{destinationOf(link)}</span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-0.5 text-[11px] text-muted-foreground">For</span>
                        {peopleOf(link, people).map((name) => <Pill key={name}>{name}</Pill>)}
                        <span className="ml-1.5 mr-0.5 text-[11px] text-muted-foreground">On</span>
                        {events.length ? events.map((event) => <Pill key={event}>{EVENT_LABELS[event]}</Pill>) : <Pill muted>Nothing yet</Pill>}
                      </span>
                      {over ? (
                        <StatusLine tone="warn" text="Not sending" detail={`This server sends to the first ${max} links only`} />
                      ) : (
                        <LinkStatusLine link={link} saved={saved} status={status[link.id]} test={tests[link.id]} linksOffered={server.notificationLinks} />
                      )}
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5 pl-[3.125rem] sm:pl-0">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5"
                      disabled={testing !== null || Boolean(problemOf(link)) || !events.length}
                      onClick={() => void runTest(link)}
                    >
                      {testing === link.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                      Send test
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0" aria-label={`More for ${link.name}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setEditing({ link, isNew: false })}><Pencil className="mr-2 h-4 w-4" /> Edit</DropdownMenuItem>
                        <DropdownMenuItem disabled={full} onSelect={() => duplicate(link)}><Copy className="mr-2 h-4 w-4" /> Duplicate</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem className="text-red-300 focus:text-red-200" onSelect={() => setRemoving(link)}><Trash2 className="mr-2 h-4 w-4" /> Remove</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <Switch
                      checked={link.enabled}
                      onCheckedChange={(enabled) => write(links.map((entry) => (entry.id === link.id ? { ...entry, enabled } : entry)))}
                      aria-label={`${link.enabled ? 'Turn off' : 'Turn on'} ${link.name}`}
                      className="ml-1"
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">
            {full ? `${links.length} of ${max} links, the most this server allows. Remove one to add another.` : `${links.length} of ${max} links.`}{' '}
            Each is sent in the background, so a slow one never holds up a play, and a failed one is tried again a few times.
          </p>
        </div>
      )}

      <div className="space-y-2 rounded-xl border bg-card/60 p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Good to know</p>
        <ul className="list-disc space-y-1.5 pl-5 leading-relaxed">
          <li>Only what happens from now on is sent. History brought in from your trackers or an import is not.</li>
          <li>
            Plays count as finished at each person's Watched after point, set under{' '}
            <button type="button" onClick={() => navigateToSettingsSection('people')} className="font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline">People</button>.
          </li>
          <li>New episodes follow the shows on each person's calendar and skip the ones muted in its episode alerts.</li>
          <li>An address on your home network, like homeassistant.local, needs this server's owner to allow it. A Nabu Casa or other public address works from anywhere.</li>
        </ul>
      </div>

      <LinkEditor
        open={editing !== null}
        link={editing?.link ?? null}
        isNew={editing?.isNew ?? false}
        people={people}
        episodesOffered={server.notificationEpisodes}
        onClose={() => setEditing(null)}
        onSave={saveLink}
        onRemove={removeLink}
      />
      <ConfirmDialog
        isOpen={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => { if (removing) removeLink(removing.id); }}
        title={`Remove ${removing?.name || 'this link'}?`}
        description="Nothing more is sent to it once you save."
        confirmText="Remove"
        variant="destructive"
      />
    </div>
  );
}
