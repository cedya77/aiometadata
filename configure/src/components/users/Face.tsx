// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useState } from 'react';
import { User } from 'lucide-react';
import { cn } from '@/lib/utils';
import { isPicture } from '@/components/users/picture';

export function Face({ name, avatar, className }: { name: string; avatar?: string; className?: string }) {
  const ring = 'h-8 w-8 rounded-full border-2 border-background';
  const [failed, setFailed] = useState<string>();
  if (isPicture(avatar) && failed !== avatar) return <img src={avatar} alt="" onError={() => setFailed(avatar)} className={cn(ring, 'bg-muted object-cover', className)} />;
  return (
    <div className={cn(ring, 'flex items-center justify-center bg-muted text-xs font-semibold text-muted-foreground', className)}>
      {name.trim()[0]?.toUpperCase() ?? <User className="h-1/2 w-1/2" />}
    </div>
  );
}
