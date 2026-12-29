// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CircleCheck, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { CodeInput, type CodeInputHandle } from '@/components/jellyfin/CodeInput';
import { Face } from '@/components/users/Face';
import { jellyfinServerAddress, useJellyfinServer } from '@/hooks/useJellyfinServer';
import { emptyCode } from '@/lib/jellyfinClient';
import { approveDevice, choosePassword, failureText, openJoin, PASSWORD_MIN, type Joined } from '@/lib/ownSignIn';

const QUIET = 'text-[#aeb3bb]';
const BIG = 'flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#f4f5f7] text-[15px] font-semibold text-[#0a0b0d] transition disabled:opacity-60';

function Shell({ person, children }: { person?: Joined | null; children: ReactNode }) {
  return (
    <main className="relative min-h-screen w-full overflow-hidden bg-[#0a0b0d] text-[#f4f5f7]">
      <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[360px] bg-[radial-gradient(90%_80%_at_25%_0%,rgba(75,131,240,0.38),transparent_70%),radial-gradient(70%_70%_at_90%_10%,rgba(217,122,31,0.22),transparent_70%)]" />
      <div className="relative mx-auto flex w-full max-w-[420px] flex-col gap-5 px-6 pb-12 pt-[88px]">
        {person ? <Face name={person.name} avatar={person.avatar ?? undefined} className="size-16 border-0 bg-[#2a3e6c] text-2xl text-[#dfe7fb]" /> : null}
        {children}
      </div>
      <Toaster />
    </main>
  );
}

function Heading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h1 className="text-[28px] font-extrabold leading-[1.15] [overflow-wrap:anywhere]">{title}</h1>
      <p className="mt-2 text-[15px] leading-normal text-[#c9cdd4]">{children}</p>
    </div>
  );
}

function PasswordForm({ fresh, username, action, hint, onSubmit }: { fresh: boolean; username?: string; action: string; hint: string; onSubmit: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(password);
    } catch (e) {
      setError(failureText(e));
      setBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-5" onSubmit={(event) => void submit(event)}>
      {username ? <input type="text" name="username" autoComplete="username" value={username} readOnly hidden /> : null}
      <div>
        <label htmlFor="join-password" className="mb-2 block text-sm font-medium">Password</label>
        <div className="relative">
          <input
            id="join-password"
            type={shown ? 'text' : 'password'}
            autoComplete={fresh ? 'new-password' : 'current-password'}
            autoCapitalize="none"
            spellCheck={false}
            value={password}
            onChange={(event) => { setPassword(event.target.value); setError(null); }}
            aria-describedby="join-password-hint"
            className="h-12 w-full rounded-xl border border-white/20 bg-[#15171b] pl-3.5 pr-[72px] text-base outline-none focus:border-[#4b83f0]"
          />
          <button type="button" onClick={() => setShown((was) => !was)} aria-pressed={shown} className={`absolute right-1 top-1 h-10 rounded-lg px-3 text-sm ${QUIET} hover:text-white`}>{shown ? 'Hide' : 'Show'}</button>
        </div>
        <p id="join-password-hint" className={`mt-2 text-[13px] ${QUIET}`}>{hint}</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
      <button type="submit" disabled={busy || password.length < (fresh ? PASSWORD_MIN : 1)} className={BIG}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : null}
        {action}
      </button>
    </form>
  );
}

function Detail({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  const onCopy = () => navigator.clipboard.writeText(value).then(() => toast.success(`${label} copied`), () => toast.error('Copying is blocked here. Select the text and copy it.'));
  return (
    <div className="flex items-center justify-between gap-3 border-t border-white/[0.07] py-3 pl-4 pr-2">
      <div className="min-w-0">
        <p className={`text-[13px] ${QUIET}`}>{label}</p>
        <p className="select-text text-sm font-medium [overflow-wrap:anywhere]">{value}</p>
      </div>
      {copy ? <button type="button" onClick={() => void onCopy()} aria-label={`Copy the ${label.toLowerCase()}`} className="h-10 shrink-0 rounded-lg px-3 text-sm text-[#c9cdd4] transition hover:bg-white/[0.07]">Copy</button> : null}
    </div>
  );
}

function Tv({ slug, password, name }: { slug: string; password: string; name: string }) {
  const [code, setCode] = useState(emptyCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const boxes = useRef<CodeInputHandle>(null);
  const approve = async (digits: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const done = await approveDevice(slug, password, digits);
      setDevice(done.device || done.app || 'Your device');
    } catch (e) {
      setError(failureText(e));
      boxes.current?.focus(0);
    } finally {
      setBusy(false);
      setCode(emptyCode());
    }
  };
  return (
    <section className="rounded-2xl border border-white/[0.09] bg-[#131417]/90 p-4">
      <h2 className="text-[15px] font-semibold">On a TV</h2>
      {device ? (
        <>
          <p className="mt-3 flex items-center gap-2.5 text-sm" role="status"><CircleCheck className="size-5 shrink-0 text-emerald-400" aria-hidden="true" />{device} is signed in as {name}.</p>
          <button type="button" onClick={() => setDevice(null)} className="mt-3 h-10 rounded-lg border border-white/15 px-3.5 text-sm font-medium transition hover:bg-white/[0.07]">Add another</button>
        </>
      ) : (
        <>
          <p className={`mb-3.5 mt-1 text-sm ${QUIET}`}>Add the server address, pick Quick Connect, then type the code it shows.</p>
          <CodeInput ref={boxes} value={code} busy={busy} invalid={Boolean(error)} onChange={(next) => { setCode(next); setError(null); }} onComplete={(digits) => void approve(digits)} />
          {error ? <p role="alert" className="mt-3 text-sm text-red-300">{error}</p> : null}
        </>
      )}
    </section>
  );
}

function Connect({ slug, person, password, chosen }: { slug: string; person: Joined; password: string; chosen: boolean }) {
  const { baseUrl } = useJellyfinServer();
  return (
    <Shell person={person}>
      <Heading title={chosen ? `You're all set, ${person.name}` : `Hi ${person.name}`}>Now sign in to your Jellyfin app.</Heading>
      <section className="overflow-hidden rounded-2xl border border-white/[0.09] bg-[#131417]/90">
        <div className="px-4 pb-3 pt-4">
          <h2 className="text-[15px] font-semibold">On a phone or computer</h2>
          <p className={`mt-1 text-sm ${QUIET}`}>Enter these in the app.</p>
        </div>
        <Detail label="Server address" value={jellyfinServerAddress(baseUrl, person.userUUID)} copy />
        <Detail label="Username" value={person.name} copy />
        <Detail label="Password" value={chosen ? 'The one you just chose' : 'The one you signed in with here'} />
      </section>
      <Tv slug={slug} password={password} name={person.name} />
      <p className={`text-[13px] leading-normal ${QUIET}`}>Bookmark this page to add another device later. It asks for your password.</p>
    </Shell>
  );
}

export default function JoinPage({ slug }: { slug: string }) {
  const [secret, setSecret] = useState(() => window.location.hash.slice(1));
  const [state, setState] = useState<'opening' | 'choose' | 'gone' | 'sign-in' | 'in'>(secret ? 'opening' : 'sign-in');
  const [person, setPerson] = useState<Joined | null>(null);
  const [password, setPassword] = useState('');
  const [chosen, setChosen] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    const follow = () => {
      const next = window.location.hash.slice(1);
      if (next) { setSecret(next); setState('opening'); }
    };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);

  useEffect(() => {
    if (state !== 'opening') return;
    let cancelled = false;
    setFailed(null);
    openJoin(slug, { secret }).then(
      (found) => { if (!cancelled) { setPerson(found); setState('choose'); } },
      (error) => {
        if (cancelled) return;
        if (error?.status === 410) setState('gone');
        else setFailed(failureText(error));
      },
    );
    return () => { cancelled = true; };
  }, [state, slug, secret]);

  const enter = (found: Joined, typed: string, fresh: boolean) => {
    // The secret is spent, and the plain address is the one to bookmark.
    window.history.replaceState(null, '', window.location.pathname);
    setPerson(found);
    setPassword(typed);
    setChosen(fresh);
    setState('in');
  };

  if (state === 'in' && person) return <Connect slug={slug} person={person} password={password} chosen={chosen} />;
  if (state === 'choose' && person) {
    return (
      <Shell person={person}>
        <Heading title={`Hi ${person.name}, choose your password`}>{person.invitedBy ? `${person.invitedBy} made you a profile. This password is yours alone, and ${person.invitedBy} can't see it.` : "A profile was made for you. This password is yours alone, and nobody else can see it."}</Heading>
        <PasswordForm
          key="choose"
          fresh
          username={person.name}
          action="Save password"
          hint={`At least ${PASSWORD_MIN} characters. You'll type it in your apps.`}
          onSubmit={async (typed) => {
            try {
              enter(await choosePassword(slug, secret, typed), typed, true);
            } catch (error) {
              if ((error as { status?: number }).status === 410) setState('gone');
              else throw error;
            }
          }}
        />
      </Shell>
    );
  }
  if (state === 'gone') {
    return (
      <Shell>
        <Heading title="This link no longer works">It was already used, cancelled or has expired. Ask whoever sent it for a new one.</Heading>
        <p className={`text-sm ${QUIET}`}>Already chose a password?</p>
        <button type="button" onClick={() => setState('sign-in')} className={BIG}>Sign in</button>
      </Shell>
    );
  }
  if (state === 'sign-in') {
    return (
      <Shell>
        <Heading title="Your profile">Sign in to connect another device.</Heading>
        <PasswordForm key="sign-in" fresh={false} action="Sign in" hint="The password you chose for your profile." onSubmit={async (typed) => enter(await openJoin(slug, { password: typed }), typed, false)} />
      </Shell>
    );
  }
  return (
    <Shell>
      {failed ? (
        <>
          <Heading title="That did not open">{failed}</Heading>
          <button type="button" onClick={() => window.location.reload()} className={BIG}>Try again</button>
        </>
      ) : <Loader2 className="mt-24 size-6 animate-spin self-center text-[#aeb3bb]" aria-label="Opening your invite" />}
    </Shell>
  );
}
