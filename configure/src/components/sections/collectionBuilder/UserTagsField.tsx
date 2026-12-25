// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Label } from '@/components/ui/label';
import { TagChip } from '@/components/TagChip';
import type { TagDef } from '@/contexts/config';

/** The tags that decide which server users see an entry, and which exports carry it. */
export function UserTagsField({ tags, value, onChange }: { tags: TagDef[]; value?: string[]; onChange: (next: string[] | undefined) => void }) {
  if (!tags.length) return null;
  const chosen = (value ?? []).filter(tag => tags.some(t => t.name === tag));
  const toggle = (name: string) => {
    const next = chosen.includes(name) ? chosen.filter(t => t !== name) : [...chosen, name];
    onChange(next.length ? next : undefined);
  };
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-medium">Tags</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map(tag => (
          <TagChip
            key={tag.name}
            name={tag.name}
            color={tag.color}
            onClick={() => toggle(tag.name)}
            pressed={chosen.includes(tag.name)}
            dimmed={chosen.length > 0 && !chosen.includes(tag.name)}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {chosen.length === 0
          ? 'Jellyfin users limited to certain tags do not see it; everyone else does. Pick tags to show it to those users, or to export it by tag.'
          : `Jellyfin users limited to certain tags see it only if they have ${chosen.length === 1 ? 'this one' : 'one of these'}. Export & share can pick it by tag too.`}
      </p>
    </div>
  );
}
