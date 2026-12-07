// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { AudioLines, House, Webhook } from 'lucide-react';
import type { NotificationKind } from '@/contexts/config';
import { cn } from '@/lib/utils';

function DiscordGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.865-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.74 19.74 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.1 13.1 0 0 1-1.872-.892.077.077 0 0 1-.008-.128c.126-.094.252-.192.372-.291a.074.074 0 0 1 .078-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.009c.12.1.246.198.373.292a.077.077 0 0 1-.006.127 12.3 12.3 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.84 19.84 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03ZM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418Zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418Z" />
    </svg>
  );
}

const TILES: Record<NotificationKind, string> = {
  discord: 'border-[#5865F2]/30 bg-[#5865F2]/15 text-[#a5adff]',
  homeassistant: 'border-[#18BCF2]/30 bg-[#18BCF2]/12 text-[#7ad8f7]',
  voicemonkey: 'border-cyan-400/25 bg-cyan-400/10 text-cyan-300',
  json: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
};

export function KindGlyph({ kind, className }: { kind: NotificationKind; className?: string }) {
  if (kind === 'discord') return <DiscordGlyph className={cn('h-4 w-4', className)} />;
  if (kind === 'homeassistant') return <House className={cn('h-4 w-4', className)} aria-hidden="true" />;
  if (kind === 'voicemonkey') return <AudioLines className={cn('h-4 w-4', className)} aria-hidden="true" />;
  return <Webhook className={cn('h-4 w-4', className)} aria-hidden="true" />;
}

/** The kind's mark in a tinted square, as the link list and the editor show it. */
export function KindIcon({ kind, size = 'md', className }: { kind: NotificationKind; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const box = size === 'lg' ? 'h-11 w-11 rounded-xl' : size === 'sm' ? 'h-7 w-7 rounded-md' : 'h-9 w-9 rounded-lg';
  const glyph = size === 'lg' ? 'h-5 w-5' : size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  return (
    <div className={cn('flex shrink-0 items-center justify-center border', box, TILES[kind], className)} aria-hidden="true">
      <KindGlyph kind={kind} className={glyph} />
    </div>
  );
}
