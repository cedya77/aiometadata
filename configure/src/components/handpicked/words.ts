// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import type { Refill } from './api';

export const joined = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

function everyText(hours: number): string {
  if (hours === 24) return 'Every day';
  if (hours === 168) return 'Every week';
  return hours % 24 ? (hours === 1 ? 'Every hour' : `Every ${hours} hours`) : `Every ${hours / 24} days`;
}

export function scheduleText({ refill, everyHours }: { refill: Refill; everyHours: number }): string {
  return refill === 'every' ? everyText(everyHours) : refill === 'low' ? 'When it runs low' : 'Only when I ask';
}
