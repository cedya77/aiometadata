// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useEffect, useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Reporting } from '@/components/settings/StepTimeline';
import { Segmented } from '@/components/settings/Segmented';
import { useConfig } from '@/contexts/ConfigContext';
import { useSave } from '@/contexts/SaveContext';
import { useJellyfinServer } from '@/hooks/useJellyfinServer';
import { useMediaServerStatus, type MediaServerId } from '@/hooks/useMediaServerStatus';
import { navigateToSettingsSection } from '@/lib/settingsRoute';
import { ago, mediaServerWebhookUrl, newWebhookKey, scrobblesMediaServer } from '@/lib/watchTracking';

const LABELS: Record<MediaServerId, string> = { plex: 'Plex', jellyfin: 'Jellyfin', emby: 'Emby' };

const GUIDE_OPTIONS = [['plex', 'Plex'], ['jellyfin', 'Jellyfin'], ['emby', 'Emby']] as const;

const GUIDES: Record<MediaServerId, { note: string; steps: string[] }> = {
  plex: {
    note: 'Needs Plex Pass on the server owner\'s account.',
    steps: [
      'In Plex Web, open Account settings from the menu at the top right, then Webhooks.',
      'Choose Add Webhook, paste the link and save.',
      'Set on the owner\'s account, it also brings in plays by the people the server is shared with.',
    ],
  },
  jellyfin: {
    note: 'Uses the official Webhook plugin from the Jellyfin plugin catalog.',
    steps: [
      'Install the Webhook plugin from Dashboard, Plugins, Catalog, then restart Jellyfin.',
      'In the plugin\'s settings, add a Generic Destination and paste the link as its Webhook Url.',
      'Tick Playback Start, Playback Progress, Playback Stop and User Data Saved, for Movies and Episodes.',
      'Turn on Send All Properties and save.',
    ],
  },
  emby: {
    note: 'Needs Emby Premiere.',
    steps: [
      'In Emby\'s server settings, open Webhooks (under Notifications on some versions) and add one.',
      'Paste the link as its URL and pick application/json as the content type if asked.',
      'Pick the playback events (start, pause, unpause, stop) and mark played or unplayed, then save.',
    ],
  },
};

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Webhook link copied to clipboard!');
  } catch {
    toast.error('Failed to copy to clipboard');
  }
}

/** The private link a Plex, Jellyfin or Emby server sends its plays to, and how to set each one up. */
export function MediaServerSetup() {
  const { config, setConfig, auth } = useConfig();
  const { persistedConfig } = useSave();
  const server = useJellyfinServer();
  const [guide, setGuide] = useState<MediaServerId>('plex');

  const key = config.mediaServerWebhookKey;
  // An imported configuration arrives without one.
  useEffect(() => {
    if (!key) setConfig((prev) => (prev.mediaServerWebhookKey ? prev : { ...prev, mediaServerWebhookKey: newWebhookKey() }));
  }, [key, setConfig]);
  const live = Boolean(key && auth.userUUID && persistedConfig && persistedConfig.mediaServerWebhookKey === key && scrobblesMediaServer(persistedConfig));
  const status = useMediaServerStatus(live, persistedConfig);
  const url = key && auth.userUUID ? mediaServerWebhookUrl(server.baseUrl, auth.userUUID, key) : '';
  const { note, steps } = GUIDES[guide];

  return (
    <div className="space-y-4">
      {!server.mediaServerWebhooks ? (
        <p className="text-xs text-amber-400">This server doesn't take media server webhooks right now, so the link is not used.</p>
      ) : !live ? (
        <Reporting tone="wait" text="Save to turn this link on" />
      ) : status?.lastAt ? (
        <Reporting tone="ok" text="Receiving plays" detail={`Last from ${LABELS[status.lastServer ?? 'plex']} ${ago(status.lastAt)}`} />
      ) : (
        <Reporting tone="wait" text="Waiting for the first play" />
      )}

      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <Input value={url || 'Save to get your link'} readOnly className="h-8 font-mono text-xs" aria-label="Media server webhook link" />
          <Button variant="outline" size="sm" className="h-8" disabled={!url} onClick={() => copy(url)} aria-label="Copy the webhook link">
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-8 gap-1.5"
            onClick={() => {
              setConfig((prev) => ({ ...prev, mediaServerWebhookKey: newWebhookKey() }));
              toast.success('New link made. Save to stop the old one.');
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" /> New link
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Keep it private: anyone with it can add plays to your history. The same link works for Plex, Jellyfin and Emby.</p>
      </div>

      <div className="space-y-2 border-t pt-3">
        <Segmented<MediaServerId> id="media-server-guide" label="Set up on" value={guide} options={GUIDE_OPTIONS} onChange={setGuide} />
        <p className="text-xs text-muted-foreground">{note}</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground/80">
          {steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </div>

      <div className="space-y-2 border-t pt-3 text-sm text-muted-foreground">
        <p>
          A play counts for the person whose name, or one of their Also known as names in{' '}
          <button type="button" onClick={() => navigateToSettingsSection('people')} className="font-medium text-foreground/80 underline-offset-2 hover:text-foreground hover:underline">People</button>
          , is the server user's name. Plays by anyone else are left out.
        </p>
        {status?.unmatched.length ? (
          <p className="text-xs text-amber-400">
            Left out, no one here goes by: {status.unmatched.map((row) => `${row.name} (${LABELS[row.server]})`).join(', ')}
          </p>
        ) : null}
        {status?.unresolved.length ? (
          <p className="text-xs text-amber-400">
            No title found for: {status.unresolved.map((row) => `${row.title} (${LABELS[row.server]})`).join(', ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
