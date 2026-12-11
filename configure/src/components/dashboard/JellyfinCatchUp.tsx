// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useJellyfinCatchUp, useJellyfinDrop, useJellyfinUndrop, type DashboardTab, type JellyfinCatchUp as CatchUpData, type JellyfinShowRow } from "@/hooks/useDashboardQueries";
import { Art } from "./JellyfinShared";
import { episodeRef, useOpenTitle } from "./jellyfinUtils";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const SOON_DAYS = 14;
const SITTING_MS = 2.5 * HOUR_MS;
const WEEKEND_MS = 15 * HOUR_MS;
// Being ready for a new episode is offered while it asks no more than twice a usual day of shows.
const STRETCH = 2;
const USUAL_DAY_MS = 1.5 * HOUR_MS;

type Group = "soon" | "stale" | "sitting" | "weekend" | "long";

function hours(ms: number): string {
  if (ms < HOUR_MS) return `${Math.max(1, Math.round(ms / 60_000))} min`;
  const h = ms / HOUR_MS;
  return `${h < 100 ? Math.round(h * 10) / 10 : Math.round(h)} h`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function inDays(at: number, now: number): string {
  const days = Math.round((at - now) / DAY_MS);
  return days <= 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
}

function ago(at: number | null, now: number): string {
  if (!at) return "a long time ago";
  const days = Math.floor((now - at) / DAY_MS);
  if (days < 14) return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  if (days < 365) return `${Math.round(days / 30)} months ago`;
  return days < 730 ? "over a year ago" : `${Math.floor(days / 365)} years ago`;
}

// Kept shows are a choice about this browser's view, held past the session.
function useKept(key: string): [Record<string, number>, (metaId: string) => void] {
  const [kept, setKept] = useState<Record<string, number>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  });
  const keep = (metaId: string) => {
    const next = { ...kept, [metaId]: Date.now() };
    setKept(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
  };
  return [kept, keep];
}

function weeksOf(ms: number, weekMs: number): string {
  const weeks = ms / weekMs;
  if (weeks < 1) return "under a week";
  return `about ${plural(Math.round(weeks * 2) / 2, "week")}`;
}

function groupOf(row: JellyfinShowRow, now: number, staleMs: number, keptAt: number, dayMs: number): Group {
  if (row.newAt && row.newAt - now <= SOON_DAYS * DAY_MS) {
    const days = Math.max(1, (row.newAt - now) / DAY_MS);
    if (!row.leftMs || row.leftMs / days <= STRETCH * dayMs) return "soon";
  }
  const touched = Math.max(row.lastWatchedAt ?? 0, keptAt);
  if (touched && now - touched > staleMs) return "stale";
  const ms = row.leftMs ?? Infinity;
  return ms <= SITTING_MS ? "sitting" : ms <= WEEKEND_MS ? "weekend" : "long";
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="space-y-3 px-4 py-6 sm:px-6">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  );
}

function Opener({ row, className, children }: { row: JellyfinShowRow; className: string; children: ReactNode }) {
  const open = useOpenTitle();
  if (!open) return <div className={className}>{children}</div>;
  return (
    <div role="button" tabIndex={0} onClick={() => open({ id: row.metaId, type: "series" })} onKeyDown={(event) => { if (event.key === "Enter") open({ id: row.metaId, type: "series" }); }} className={`${className} cursor-pointer`}>
      {children}
    </div>
  );
}

const leftLine = (row: JellyfinShowRow) => `${plural(row.left ?? 0, "episode")} left`;
const timeOf = (row: JellyfinShowRow) => (row.leftMs ? hours(row.leftMs) : null);

function WideCard({ row, children }: { row: JellyfinShowRow; children: ReactNode }) {
  return (
    <Opener row={row} className="flex gap-4 rounded-2xl bg-white/[0.035] p-3.5 ring-1 ring-white/[0.08] transition hover:bg-white/[0.06]">
      <div className="w-[76px] shrink-0 sm:w-[92px]"><Art src={row.posterUrl} title={row.title} wide={false} /></div>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <p className="truncate text-[15px] font-semibold" title={row.title}>{row.title}</p>
        {children}
      </div>
    </Opener>
  );
}

function PosterCard({ row, progress }: { row: JellyfinShowRow; progress?: boolean }) {
  const time = timeOf(row);
  const pct = row.total ? Math.min(100, Math.round(((row.watched ?? 0) / row.total) * 100)) : null;
  return (
    <Opener row={row} className="group flex flex-col gap-1.5">
      <div className="relative">
        <Art src={row.posterUrl} title={row.title} wide={false} />
        {time && <span className="absolute bottom-2 right-2 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-semibold tabular-nums">{time}</span>}
      </div>
      <p className="truncate text-sm font-medium" title={row.title}>{row.title}</p>
      <p className="truncate text-xs text-muted-foreground">{row.left} left{row.next ? ` · from ${episodeRef(row.next)}` : ""}</p>
      {progress && pct !== null && (
        <div className="h-[3px] overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-blue-400" style={{ width: `${Math.max(2, pct)}%` }} /></div>
      )}
    </Opener>
  );
}

function Posters({ rows, progress }: { rows: JellyfinShowRow[]; progress?: boolean }) {
  return (
    <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 sm:gap-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7">
      {rows.map((row) => <PosterCard key={row.metaId} row={row} progress={progress} />)}
    </div>
  );
}

function Tile({ value, label, tone }: { value: number; label: string; tone: string }) {
  return (
    <div className={`min-w-0 flex-1 basis-0 rounded-2xl px-3 py-3 ring-1 sm:min-w-[150px] sm:flex-none sm:basis-auto sm:px-4 ${tone}`}>
      <p className="text-2xl font-extrabold tabular-nums">{value}</p>
      <p className="text-xs text-white/80">{label}</p>
    </div>
  );
}

export default function JellyfinCatchUp({ userUUID, profile, activeTab }: { userUUID: string; profile: string | null; activeTab: DashboardTab }) {
  const [fresh, setFresh] = useState(0);
  const { data, isLoading, isError, isFetching } = useJellyfinCatchUp(userUUID, profile, fresh, { activeTab });
  const [kept, keepShow] = useKept(`jellyfin.catchUp.kept.${userUUID}.${profile ?? ""}`);
  const [busy, setBusy] = useState<string | null>(null);
  const drop = useJellyfinDrop();
  const undrop = useJellyfinUndrop();
  const queryClient = useQueryClient();

  if (isLoading && !data) {
    return <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground sm:px-6"><Loader2 className="h-4 w-4 animate-spin" /> Reading your shows…</p>;
  }
  if (isError || !data) return <p className="px-4 py-6 text-sm text-red-500 sm:px-6">Could not read this profile's shows.</p>;

  const reread = () => {
    void queryClient.invalidateQueries({ queryKey: ["dashboard", "jellyfin", "catch-up", userUUID] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard", "jellyfin", "shows", userUUID] });
  };
  const dropShow = async (row: JellyfinShowRow) => {
    setBusy(row.metaId);
    try {
      if (!(await drop(userUUID, profile, row.metaId))) throw new Error(`Could not drop ${row.title}`);
      reread();
      toast.success(`Dropped ${row.title}`, {
        duration: 8000,
        action: {
          label: "Undo",
          onClick: () => void undrop(userUUID, profile, row.metaId).then(
            (undone) => (undone ? reread() : toast.error(`${row.title} could not be picked back up`)),
            (error) => toast.error(error instanceof Error ? error.message : "Undo failed"),
          ),
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Drop failed");
    } finally {
      setBusy(null);
    }
  };
  return <Plan data={data} kept={kept} busy={busy} isFetching={isFetching} onRebuild={() => setFresh((n) => n + 1)} onKeep={(row) => keepShow(row.metaId)} onDrop={(row) => void dropShow(row)} />;
}

function Plan({ data, kept, busy, isFetching, onRebuild, onKeep, onDrop }: {
  data: CatchUpData;
  kept: Record<string, number>;
  busy: string | null;
  isFetching: boolean;
  onRebuild: () => void;
  onKeep: (row: JellyfinShowRow) => void;
  onDrop: (row: JellyfinShowRow) => void;
}) {
  const now = Date.now();
  const staleMs = data.staleDays * DAY_MS;
  const groups: Record<Group, JellyfinShowRow[]> = { soon: [], stale: [], sitting: [], weekend: [], long: [] };
  for (const row of data.rows) groups[groupOf(row, now, staleMs, kept[row.metaId] ?? 0, data.pace?.dayMs || USUAL_DAY_MS)].push(row);
  const byTime = (a: JellyfinShowRow, b: JellyfinShowRow) => (a.leftMs ?? Infinity) - (b.leftMs ?? Infinity);
  groups.soon.sort((a, b) => (a.newAt ?? 0) - (b.newAt ?? 0));
  groups.sitting.sort(byTime);
  groups.weekend.sort(byTime);
  groups.long.sort(byTime);
  groups.stale.sort((a, b) => (a.lastWatchedAt ?? 0) - (b.lastWatchedAt ?? 0));
  const totalMs = data.rows.reduce((sum, row) => sum + (row.leftMs ?? 0), 0);
  const untimed = data.rows.filter((row) => !row.leftMs).length;
  const pace = data.pace;

  const rebuild = (
    <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={onRebuild} disabled={isFetching}>
      <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Rebuild
    </Button>
  );

  if (!data.rows.length) {
    return (
      <section className="flex flex-wrap items-center justify-between gap-2 px-4 py-10 sm:px-6">
        <div>
          <h1 className="text-2xl font-bold">You're caught up.</h1>
          <p className="text-sm text-muted-foreground">Every show in Up Next is on its latest aired episode.</p>
        </div>
        {rebuild}
      </section>
    );
  }

  return (
    <div className={`divide-y divide-white/[0.06] transition-opacity ${isFetching ? "opacity-70" : ""}`}>
      <section className="flex flex-wrap items-end justify-between gap-6 px-4 py-8 sm:px-6">
        <div className="min-w-0 max-w-2xl flex-1 basis-[420px]">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-400">Catch up</p>
            {rebuild}
          </div>
          <h1 className="mt-2 text-3xl font-extrabold tracking-tight sm:text-5xl">{plural(data.rows.length, "show")} waiting on you.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            About <b className="text-foreground">{hours(totalMs)}</b> of aired episodes after the ones you're on.
            {pace && pace.weekMs > 0 && <> At your usual <b className="text-foreground">{hours(pace.weekMs)} of shows a week</b>, that's {weeksOf(totalMs, pace.weekMs)}.</>}
            {untimed > 0 && <> {untimed === 1 ? "One show has" : `${untimed} shows have`} no episode lengths, so {untimed === 1 ? "it is" : "they are"} not counted.</>}
          </p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto sm:gap-2.5">
          <Tile value={groups.soon.length} label="new episodes on the way" tone="bg-amber-400/[0.08] ring-amber-400/25 [&>p:first-child]:text-amber-300" />
          <Tile value={groups.sitting.length} label="done in one sitting" tone="bg-emerald-400/[0.07] ring-emerald-400/20 [&>p:first-child]:text-emerald-300" />
          <Tile value={groups.stale.length} label={`untouched for ${data.staleDays}+ days`} tone="bg-white/[0.04] ring-white/10" />
        </div>
      </section>

      {groups.soon.length > 0 && (
        <Section title="Before new episodes land" hint={`Shows with a new episode in the next ${SOON_DAYS} days, and what it takes to be ready for it.`}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.soon.map((row) => {
              const days = Math.max(1, (row.newAt! - now) / DAY_MS);
              const perDay = row.leftMs ? row.leftMs / days : null;
              const tight = Boolean(perDay && pace && perDay > pace.dayMs);
              const quiet = row.lastWatchedAt && now - row.lastWatchedAt > staleMs ? ` · last watched ${ago(row.lastWatchedAt, now)}` : "";
              return (
                <WideCard key={row.metaId} row={row}>
                  <p className="truncate text-xs text-muted-foreground">Next: {episodeRef(row.next)}{quiet}</p>
                  <p className="text-sm"><b>{leftLine(row)}</b>{timeOf(row) && <span className="text-muted-foreground"> · {timeOf(row)}</span>}</p>
                  <span className="self-start rounded-full bg-amber-400/[0.12] px-2.5 py-0.5 text-xs font-semibold text-amber-300">New episode {inDays(row.newAt!, now)}</span>
                  <p className={`mt-auto text-xs ${tight ? "text-red-300" : "text-emerald-300"}`}>
                    {row.left === 1
                      ? "One episode to go."
                      : perDay
                        ? `About ${hours(perDay)} a day to be ready.${tight && pace ? ` Your usual day is ${hours(pace.dayMs)}.` : ""}`
                        : ""}
                  </p>
                </WideCard>
              );
            })}
          </div>
        </Section>
      )}

      {groups.sitting.length > 0 && (
        <Section title="Finish in one sitting" hint="Two and a half hours or less to the end of what's aired.">
          <Posters rows={groups.sitting} />
        </Section>
      )}

      {groups.weekend.length > 0 && (
        <Section title="A weekend each" hint="Up to fifteen hours left. Shortest first.">
          <Posters rows={groups.weekend} progress />
        </Section>
      )}

      {groups.long.length > 0 && (
        <Section title="The long haul" hint={pace && pace.weekMs > 0 ? "Big backlogs. Weeks are at your usual pace, if this were the only show you watched." : "Big backlogs."}>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.long.map((row) => (
              <WideCard key={row.metaId} row={row}>
                <p className="truncate text-xs text-muted-foreground">Next: {episodeRef(row.next)}</p>
                <p className="text-2xl font-extrabold tracking-tight tabular-nums">{timeOf(row) ?? leftLine(row)}</p>
                <p className="text-xs text-muted-foreground">{leftLine(row)}{row.leftMs && pace && pace.weekMs > 0 ? ` · ${weeksOf(row.leftMs, pace.weekMs)}` : ""}</p>
              </WideCard>
            ))}
          </div>
        </Section>
      )}

      {groups.stale.length > 0 && (
        <Section title={`Untouched for ${data.staleDays}+ days`} hint="Still in Up Next. Keep them, or drop them so Up Next only holds what you're watching.">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.stale.map((row) => (
              <div key={row.metaId} className="flex items-center gap-4 rounded-2xl border border-dashed border-white/[0.14] bg-white/[0.025] p-3">
                <div className="w-16 shrink-0 opacity-75"><Art src={row.posterUrl} title={row.title} wide={false} /></div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="truncate text-[15px] font-semibold" title={row.title}>{row.title}</p>
                  <p className="text-xs text-muted-foreground">Last watched {ago(row.lastWatchedAt, now)} · {row.left} left{timeOf(row) ? ` · ${timeOf(row)}` : ""}</p>
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" className="h-8 rounded-full px-4" onClick={() => onKeep(row)}>Keep</Button>
                    <Button size="sm" variant="outline" className="h-8 rounded-full px-4" disabled={busy === row.metaId} onClick={() => onDrop(row)}>
                      {busy === row.metaId && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />} Drop
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
