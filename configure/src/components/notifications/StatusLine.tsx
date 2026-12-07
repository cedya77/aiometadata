// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { cn } from '@/lib/utils';

export type StatusTone = 'ok' | 'warn' | 'fail' | 'idle';

const DOTS: Record<StatusTone, string> = {
  ok: 'bg-emerald-400',
  warn: 'bg-amber-400',
  fail: 'bg-red-400',
  idle: 'bg-muted-foreground/40',
};

/** A dot, what it means, and an optional muted detail, on one wrapping line. */
export function StatusLine({ tone, text, detail, className }: { tone: StatusTone; text: string; detail?: string | null; className?: string }) {
  return (
    <p className={cn('flex min-w-0 items-start gap-2 text-xs leading-5', className)} role="status">
      <span className={cn('mt-[0.4375rem] h-1.5 w-1.5 shrink-0 rounded-full', DOTS[tone], tone === 'ok' && 'shadow-[0_0_6px] shadow-emerald-400/60')} aria-hidden="true" />
      <span className="min-w-0 break-words">
        <span className={cn('font-medium', tone === 'fail' ? 'text-red-300' : tone === 'warn' ? 'text-amber-200' : 'text-foreground/80')}>{text}</span>
        {detail ? <><span className="mx-1.5 text-muted-foreground/50" aria-hidden="true">·</span><span className="text-muted-foreground">{detail}</span></> : null}
      </span>
    </p>
  );
}
