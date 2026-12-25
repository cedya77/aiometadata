// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';

export function TagSearchInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search tags"
        aria-label="Search tags"
        className="h-9 pl-9"
      />
    </div>
  );
}

export function NoTagMatches({ query }: { query: string }) {
  return <p className="px-3 py-6 text-center text-sm text-muted-foreground">No tags match "{query.trim()}".</p>;
}
