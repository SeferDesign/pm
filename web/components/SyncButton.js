'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { plural, sourceLabels, timeAgo } from '../lib/format.js';
import { Button } from './ui/button.js';
import { SidebarMenuButton } from './ui/sidebar.js';

/** Refreshes every source (or one), then reloads the page's data. `sidebar` renders it as a sidebar menu item. */
export default function SyncButton({ source, label = 'Sync', variant = 'outline' }) {
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  // How the last sync went, for the sidebar's button: when it finished, and which sources are failing. Read again on each page
  // and every minute, so it is never long out of date. The button works without it.
  const [runs, setRuns] = useState(null);
  const watching = variant === 'sidebar';
  const load = useCallback(() => apiFetch('/sync').then(setRuns, () => {}), []);
  useEffect(() => {
    if (!watching) return undefined;
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [watching, load, pathname]);
  // Re-read each minute so "5 minutes ago" keeps moving between loads.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!watching) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(timer);
  }, [watching]);
  const lastSync = runs?.map((run) => run.finished_at).filter(Boolean).sort().at(-1);
  const failing = runs?.filter((run) => run.finished_at && !run.ok) ?? [];

  async function sync() {
    setBusy(true);
    if (await syncSources({ source })) {
      router.refresh();
      if (watching) load();
    }
    setBusy(false);
  }

  const status = runs
    ? `Sync all sources. Last synced ${timeAgo(lastSync)}${failing.length ? `; ${plural(failing.length, 'source')} with problems (${failing.map((run) => sourceLabels[run.source] || run.source).join(', ')})` : ''}.`
    : 'Sync all sources';

  if (variant === 'sidebar') {
    // Like the Mac sidebar: a small, quiet "Last synced 5 minutes ago" line that a click also starts a sync from.
    const text = busy ? 'Syncing…' : !runs ? label : lastSync ? `Last synced ${timeAgo(lastSync)}` : 'Not synced yet';
    return (
      <SidebarMenuButton type="button" size="sm" tooltip={busy ? 'Syncing…' : status} onClick={sync} disabled={busy} aria-busy={busy} aria-label={busy ? 'Syncing' : status} className="text-muted-foreground">
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <RefreshCw className={busy ? 'size-3 animate-spin text-info' : 'size-3'} aria-hidden="true" />
          {failing.length && !busy ? <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500" aria-hidden="true" /> : null}
        </span>
        <span>{text}</span>
      </SidebarMenuButton>
    );
  }

  return (
    <Button type="button" variant={variant} size="sm" onClick={sync} disabled={busy}>
      <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
      {busy ? 'Syncing…' : label}
    </Button>
  );
}
