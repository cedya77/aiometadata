// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Bell, BellRing, Loader2, Send } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { isOwnPage } from "@/lib/ownPage";
import { useEpisodeAlertActions, useEpisodeAlerts, type DashboardTab, type EpisodeAlertDevice, type EpisodeAlertSettings } from "@/hooks/useDashboardQueries";

const WORKER = "/episode-alerts-sw.js";
const DEFAULT_QUIET: [number, number] = [23, 7];

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(" ");

type Support = "ok" | "install" | "none";

function support(): Support {
  const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const able = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (apple && !installed) return "install";
  return able ? "ok" : "none";
}

const scopeOf = (userUUID: string): string => (isOwnPage() ? `/jellyfin-page/${encodeURIComponent(userUUID)}` : "/dashboard");

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = `${base64}${"=".repeat((4 - (base64.length % 4)) % 4)}`.replace(/-/g, "+").replace(/_/g, "/");
  const text = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(text.length));
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

function deviceOf(subscription: PushSubscription): EpisodeAlertDevice {
  const json = subscription.toJSON();
  return { endpoint: subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" } };
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

// Read fresh each time: subscribing can change it.
const permission = (): NotificationPermission => Notification.permission;

const hourLabel = (hour: number) => new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric" });
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

async function activeWorker(scope: string): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(WORKER, { scope });
  if (registration.active) return registration;
  const pending = registration.installing ?? registration.waiting;
  await new Promise<void>((resolve, reject) => {
    if (!pending) return resolve();
    const timer = setTimeout(() => reject(new Error("The notification helper did not start")), 15_000);
    pending.addEventListener("statechange", () => {
      if (pending.state === "activated") {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return registration;
}

function HourPicker({ value, onChange, disabled, label }: { value: number; onChange: (hour: number) => void; disabled?: boolean; label: string }) {
  return (
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))} disabled={disabled}>
      <SelectTrigger aria-label={label} className="glass h-8 w-28 rounded-full border-0 text-xs">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="max-h-64">
        {HOURS.map((hour) => <SelectItem key={hour} value={String(hour)}>{hourLabel(hour)}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export default function EpisodeAlerts({ userUUID, profile, profileName, activeTab, shows }: { userUUID: string; profile: string | null; profileName: string; activeTab: DashboardTab; shows: Array<{ id: string; name: string }> }) {
  const able = useMemo(support, []);
  const scope = scopeOf(userUUID);
  const [open, setOpen] = useState(false);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [worker, setWorker] = useState<ServiceWorkerRegistration | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { data, isLoading } = useEpisodeAlerts(userUUID, profile, subscription?.endpoint ?? null, { activeTab });
  const { save, remove, test, mute } = useEpisodeAlertActions();
  const where = isOwnPage() ? "own" : "dashboard";
  const memoryKey = `episode-alerts:${scope}:${profile ?? ""}`;
  const remember = (endpoint: string | null) => {
    try {
      if (endpoint) localStorage.setItem(memoryKey, endpoint);
      else localStorage.removeItem(memoryKey);
    } catch {
      /* a browser without storage cannot carry alerts to a new address */
    }
  };
  const recalled = (): string | null => {
    try {
      return localStorage.getItem(memoryKey);
    } catch {
      return null;
    }
  };
  const carried = useRef(false);

  useEffect(() => {
    if (able !== "ok") return;
    let gone = false;
    navigator.serviceWorker.getRegistration(scope)
      .then((registration) => registration?.pushManager.getSubscription() ?? null)
      .then((held) => { if (!gone) setSubscription(held); })
      .catch(() => undefined);
    return () => { gone = true; };
  }, [able, scope]);

  // Ready before the tap: Safari only asks for permission from a tap, so turning on goes straight to subscribing.
  useEffect(() => {
    if (!open || able !== "ok" || !data?.enabled || worker) return;
    activeWorker(scope).then(setWorker).catch(() => undefined);
  }, [open, able, data?.enabled, scope, worker]);

  // A push service can give a browser a new address; the alerts this browser had move to it.
  useEffect(() => {
    if (carried.current || !subscription || !data?.enabled || data.subscribed || Notification.permission !== "granted") return;
    const before = recalled();
    if (!before || before === subscription.endpoint) return;
    carried.current = true;
    save(userUUID, profile, deviceOf(subscription), { timeZone: timeZone() }, where, before)
      .then(() => remember(subscription.endpoint))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscription, data?.enabled, data?.subscribed]);

  const granted = able === "ok" && Notification.permission === "granted";
  const on = Boolean(subscription && data?.subscribed && granted);
  const settings = data?.settings ?? null;
  const muted = useMemo(() => new Map((data?.muted ?? []).map((show) => [show.id, show.name])), [data?.muted]);
  const listed = useMemo(() => {
    const all = new Map(shows.map((show) => [show.id, show.name]));
    for (const [id, name] of muted) if (!all.has(id)) all.set(id, name);
    return [...all].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [shows, muted]);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    try {
      await work();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const blocked = () => new Error("Notifications are blocked for this site. Allow them in your browser or system settings, then try again.");

  const turnOn = () => run("on", async () => {
    const publicKey = data?.publicKey;
    if (!publicKey) throw new Error("Episode alerts are off on this server");
    if (permission() === "denied") throw blocked();
    const registration = worker ?? await activeWorker(scope);
    const options = { userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) };
    let next = await registration.pushManager.getSubscription();
    if (!next) {
      try {
        // Subscribing asks for permission itself, inside the tap.
        next = await registration.pushManager.subscribe(options);
      } catch (error) {
        if (permission() === "denied") throw blocked();
        if (permission() !== "default") throw error;
        // A browser that wants permission asked first.
        const answer = await Notification.requestPermission();
        if (answer !== "granted") throw answer === "denied" ? blocked() : new Error("Notifications were not allowed");
        next = await registration.pushManager.subscribe(options);
      }
    }
    await save(userUUID, profile, deviceOf(next), { timeZone: timeZone() }, where, recalled());
    remember(next.endpoint);
    setSubscription(next);
    await test(userUUID, profile, next.endpoint).catch(() => undefined);
    toast.success("Episode alerts are on", { description: "A test alert is on its way." });
  });

  const turnOff = () => run("off", async () => {
    if (!subscription) return;
    const others = await remove(userUUID, profile, subscription.endpoint);
    remember(null);
    if (others === 0) {
      await subscription.unsubscribe().catch(() => undefined);
      setSubscription(null);
    }
    toast.success("Episode alerts are off on this device");
  });

  const change = (next: Partial<EpisodeAlertSettings>) => run("settings", async () => {
    if (!subscription) return;
    await save(userUUID, profile, deviceOf(subscription), { ...next, timeZone: timeZone() }, where);
  });

  const sendTest = () => run("test", async () => {
    if (!subscription) return;
    await test(userUUID, profile, subscription.endpoint);
    toast.success("Test alert sent");
  });

  const toggleShow = (id: string, name: string, follow: boolean) => run(`show:${id}`, () => mute(userUUID, profile, id, name, !follow));

  const quietOn = settings?.quietFrom !== null && settings?.quietFrom !== undefined;

  return (
    <>
      <button
        type="button"
        aria-label="Episode alerts"
        title="Episode alerts"
        onClick={() => setOpen(true)}
        className={cx("glass flex size-9 items-center justify-center rounded-full transition-colors hover:bg-black/50", on && "text-blue-400")}
      >
        {on ? <BellRing className="size-4" /> : <Bell className="size-4" />}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Episode alerts</DialogTitle>
            <DialogDescription>A notification on this device when one of {profileName}'s episodes airs.</DialogDescription>
          </DialogHeader>

          {able === "install" && (
            <p className="rounded-xl bg-white/[0.04] p-3 text-sm leading-relaxed text-muted-foreground ring-1 ring-white/[0.06]">
              On iPhone and iPad, alerts work from the Home Screen. Tap Share, then Add to Home Screen, and turn alerts on from the page it adds.
            </p>
          )}
          {able === "none" && (
            <p className="rounded-xl bg-white/[0.04] p-3 text-sm text-muted-foreground ring-1 ring-white/[0.06]">This browser cannot show notifications from a web page.</p>
          )}
          {able === "ok" && data && !data.enabled && (
            <p className="rounded-xl bg-white/[0.04] p-3 text-sm text-muted-foreground ring-1 ring-white/[0.06]">Episode alerts are off on this server.</p>
          )}

          {able === "ok" && (isLoading || data?.enabled) && (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">On this device</p>
                  <p className="text-xs text-muted-foreground">{on ? "Alerts come to this device." : "Turn on to get alerts here."}</p>
                </div>
                {busy === "on" || busy === "off" ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : (
                  <Switch checked={on} disabled={isLoading || Boolean(busy)} onCheckedChange={(next) => void (next ? turnOn() : turnOff())} aria-label="Episode alerts on this device" />
                )}
              </div>

              {on && settings && (
                <>
                  <div className="space-y-2">
                    <p className="text-sm font-medium">When</p>
                    <div className="glass flex h-9 items-center rounded-full p-0.5">
                      {([["each", "As each one airs"], ["digest", "Once a day"]] as const).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() => settings.mode !== mode && void change({ mode })}
                          className={cx("h-full flex-1 rounded-full px-3 text-sm font-medium transition-colors", settings.mode === mode ? "bg-white/15 text-foreground" : "text-muted-foreground hover:text-foreground")}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {settings.mode === "each"
                        ? "An alert when each episode airs. Episodes with only an air date come in the morning summary."
                        : "One summary a day of everything that aired since the last one."}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm">{settings.mode === "each" ? "Morning summary at" : "Summary at"}</p>
                    <HourPicker label="Summary time" value={settings.digestHour} disabled={Boolean(busy)} onChange={(digestHour) => void change({ digestHour })} />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm">Quiet hours</p>
                        <p className="text-xs text-muted-foreground">Alerts wait until the quiet hours end.</p>
                      </div>
                      <Switch
                        checked={quietOn}
                        disabled={Boolean(busy)}
                        onCheckedChange={(next) => void change(next ? { quietFrom: DEFAULT_QUIET[0], quietTo: DEFAULT_QUIET[1] } : { quietFrom: null, quietTo: null })}
                        aria-label="Quiet hours"
                      />
                    </div>
                    {quietOn && (
                      <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
                        From <HourPicker label="Quiet from" value={settings.quietFrom ?? DEFAULT_QUIET[0]} disabled={Boolean(busy)} onChange={(quietFrom) => void change({ quietFrom, quietTo: settings.quietTo ?? DEFAULT_QUIET[1] })} />
                        to <HourPicker label="Quiet until" value={settings.quietTo ?? DEFAULT_QUIET[1]} disabled={Boolean(busy)} onChange={(quietTo) => void change({ quietFrom: settings.quietFrom ?? DEFAULT_QUIET[0], quietTo })} />
                      </div>
                    )}
                  </div>

                  <button type="button" disabled={Boolean(busy)} onClick={() => void sendTest()} className="glass flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium hover:bg-white/15 disabled:opacity-50">
                    {busy === "test" ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Send a test alert
                  </button>
                </>
              )}

              {on && listed.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Shows</p>
                  <p className="text-xs text-muted-foreground">The shows in this calendar view, and any you have muted.</p>
                  <ul className="divide-y divide-white/[0.06] rounded-xl bg-white/[0.03] ring-1 ring-white/[0.06]">
                    {listed.map((show) => (
                      <li key={show.id} className="flex items-center justify-between gap-3 px-3 py-2">
                        <span className={cx("min-w-0 truncate text-sm", muted.has(show.id) && "text-muted-foreground")}>{show.name}</span>
                        {busy === `show:${show.id}` ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : (
                          <Switch checked={!muted.has(show.id)} disabled={Boolean(busy)} onCheckedChange={(follow) => void toggleShow(show.id, show.name, follow)} aria-label={`Alerts for ${show.name}`} className="scale-90" />
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
