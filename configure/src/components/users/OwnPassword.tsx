// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Loader2, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { encode } from 'uqr';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { askOwnSignIns, failureText, type OwnSignIn, type OwnSignIns } from '@/lib/ownSignIn';
import { cn } from '@/lib/utils';

const READ_AGAIN_MS = 15_000;

const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

function joinedDay(at: number): string {
  const then = new Date(at);
  return then.toDateString() === new Date().toDateString() ? 'today' : then.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

export interface PeopleSignIns {
  held: OwnSignIns | null;
  failed: boolean;
  act: (act: 'invite' | 'cancel' | 'remove', person: string) => Promise<OwnSignIns>;
}

/** Everyone's own sign-ins, read again after a save and when the page is looked at again, since the person joins elsewhere. */
export function usePeopleSignIns(userUUID: string, password: string | undefined, active: boolean): PeopleSignIns {
  const [held, setHeld] = useState<OwnSignIns | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!active || !userUUID) return;
    let cancelled = false;
    let last = 0;
    const read = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < READ_AGAIN_MS) return;
      last = Date.now();
      askOwnSignIns(userUUID, password).then(
        (next) => { if (!cancelled) { setHeld(next); setFailed(false); } },
        () => { if (!cancelled) setFailed(true); },
      );
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => { cancelled = true; document.removeEventListener('visibilitychange', read); };
  }, [userUUID, password, active]);
  const act = useCallback(async (what: 'invite' | 'cancel' | 'remove', person: string) => {
    const next = await askOwnSignIns(userUUID, password, what, person);
    setHeld(next);
    return next;
  }, [userUUID, password]);
  return { held, failed, act };
}

/** The word under a person's name, or null when their sign-in says nothing of note. */
export function signInWord(own: OwnSignIn | undefined): string | null {
  if (own?.invite) return 'Invited';
  return own?.joinedAt ? 'Has own password' : null;
}

function QrCode({ text }: { text: string }) {
  const { size, path } = useMemo(() => {
    const code = encode(text, { ecc: 'M', border: 0 });
    return { size: code.size, path: code.data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('') };
  }, [text]);
  return (
    <svg viewBox={`-3 -3 ${size + 6} ${size + 6}`} role="img" aria-label="QR code of the invite link" shapeRendering="crispEdges" className="mx-auto w-44 rounded-xl bg-white p-1 sm:w-full">
      <path fill="#0c0c0e" d={path} />
    </svg>
  );
}

function InviteDialog({ name, invite, busy, open, onOpenChange, onCancel }: { name: string; invite: { path: string; expiresAt: number }; busy: boolean; open: boolean; onOpenChange: (open: boolean) => void; onCancel: () => void }) {
  const link = `${window.location.origin}${invite.path}`;
  const canShare = typeof navigator.share === 'function';
  const copy = () => navigator.clipboard.writeText(link).then(() => toast.success('Invite link copied'), () => toast.error('Copying is blocked here. Select the link and copy it.'));
  const share = () => navigator.share({ title: `Your profile, ${name}`, url: link }).catch((error: unknown) => {
    if (!(error instanceof DOMException && error.name === 'AbortError')) toast.error('Sharing did not open. Copy the link instead.');
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-5">
        <DialogHeader className="text-left">
          <DialogTitle>Invite {name}</DialogTitle>
          <DialogDescription>Send this link in any chat, or let them scan it.</DialogDescription>
        </DialogHeader>
        <div className="grid items-center gap-5 sm:grid-cols-[10.5rem_minmax(0,1fr)]">
          <QrCode text={link} />
          <div className="min-w-0 space-y-3">
            <p className="select-all break-all rounded-lg border bg-muted/40 px-3 py-2.5 font-mono text-xs leading-relaxed">{link}</p>
            <div className="flex flex-wrap gap-2">
              {canShare ? <Button onClick={() => void share()}><Share2 className="mr-2 h-4 w-4" />Share</Button> : null}
              <Button variant={canShare ? 'outline' : 'default'} onClick={() => void copy()}><Copy className="mr-2 h-4 w-4" />Copy link</Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">Whoever opens it first can set the password, so send it only to {name}. It works once and opens only this profile.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-xs text-muted-foreground">
          <span>Expires {day(invite.expiresAt)}</span>
          <Button variant="ghost" size="sm" className="text-red-400 hover:text-red-300" disabled={busy} onClick={onCancel}>Cancel invite</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function OwnPassword({ person, name, own, signIns, unsaved }: { person: string; name: string; own: OwnSignIn | undefined; signIns: PeopleSignIns; unsaved: boolean }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const note = 'max-w-prose text-xs leading-relaxed text-muted-foreground';
  const quiet = 'text-red-400 hover:text-red-300';

  const run = async (act: 'invite' | 'cancel' | 'remove', done: () => void) => {
    setBusy(true);
    try {
      await signIns.act(act, person);
      done();
    } catch (error) {
      toast.error(failureText(error));
    } finally {
      setBusy(false);
    }
  };
  const invite = () => run('invite', () => setOpen(true));
  const cancel = () => run('cancel', () => { setOpen(false); toast.success('Invite cancelled'); });
  const remove = () => run('remove', () => { setRemoving(false); toast.success(`${name} is signed out everywhere`); });

  if (unsaved) return <p className={note}>Save first, then you can invite {name}.</p>;
  if (!signIns.held) {
    return signIns.failed
      ? <p className={note}>Couldn't load this. Reload the page to try again.</p>
      : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  }

  const status = (tone: string, text: string, more: string) => (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
      <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', tone)} />
      {text}
      <span className="text-muted-foreground">{more}</span>
    </p>
  );
  const dialog = own?.invite ? <InviteDialog name={name} invite={own.invite} busy={busy} open={open} onOpenChange={setOpen} onCancel={() => void cancel()} /> : null;

  if (removing) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-medium">Remove {name}'s access?</p>
        <p className={note}>They're signed out on every device and their password stops working. Their history and catalogs stay.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" className={quiet} disabled={busy} onClick={() => void remove()}>Remove access</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setRemoving(false)}>Keep it</Button>
        </div>
      </div>
    );
  }

  const joined = own?.joinedAt
    ? status('bg-emerald-400', `Joined ${joinedDay(own.joinedAt)}`, own.devices ? `${own.devices} ${own.devices === 1 ? 'device' : 'devices'} signed in` : 'No device signed in yet')
    : null;

  return (
    <div className="space-y-3" aria-live="polite">
      {joined}
      {own?.invite ? status('bg-amber-400', joined ? 'New invite sent' : 'Invited', `Link expires ${day(own.invite.expiresAt)}`) : null}
      <div className="flex flex-wrap gap-2">
        {own?.invite ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setOpen(true)}>Show link</Button>
            <Button variant="ghost" size="sm" className={quiet} disabled={busy} onClick={() => void cancel()}>Cancel invite</Button>
          </>
        ) : (
          <Button variant={joined ? 'outline' : 'default'} size="sm" disabled={busy} onClick={() => void invite()}>
            {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
            {joined ? 'New invite' : `Invite ${name}`}
          </Button>
        )}
        {joined ? <Button variant="ghost" size="sm" className={quiet} disabled={busy} onClick={() => setRemoving(true)}>Remove access</Button> : null}
      </div>
      <p className={note}>
        {joined
          ? 'Forgot their password? A new invite lets them choose another. The old one keeps working until they do, then their devices sign in again.'
          : "Their password opens this profile only. It never opens your settings, your keys or anyone else's profile."}
      </p>
      {dialog}
    </div>
  );
}
