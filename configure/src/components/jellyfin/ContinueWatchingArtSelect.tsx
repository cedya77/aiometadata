// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { ContinueWatchingArt } from '@/contexts/config';

const LABELS: Record<ContinueWatchingArt, string> = {
  app: "App's choice",
  thumbnail: 'Episode thumbnail',
  landscape: 'Landscape',
  background: 'Background',
  poster: 'Poster',
};
const INHERIT = 'inherit';

/** Given `inherited`, unset follows that choice; without it, unset is the app's choice. */
export function ContinueWatchingArtSelect({ id, value, inherited, onChange }: {
  id: string;
  value?: ContinueWatchingArt;
  inherited?: ContinueWatchingArt;
  onChange: (value: ContinueWatchingArt | undefined) => void;
}) {
  return (
    <Select value={value ?? (inherited ? INHERIT : 'app')} onValueChange={(next) => onChange(next === INHERIT ? undefined : next as ContinueWatchingArt)}>
      <SelectTrigger id={id} aria-label="Continue Watching image" className={inherited ? 'w-full sm:w-[310px]' : 'w-full sm:w-[200px]'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {inherited ? <SelectItem value={INHERIT}>Same as everyone ({LABELS[inherited]})</SelectItem> : null}
        {Object.entries(LABELS).map(([art, label]) => <SelectItem key={art} value={art}>{label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
