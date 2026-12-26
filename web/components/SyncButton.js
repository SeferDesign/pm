'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { accountState } from '../lib/accounts.js';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { plural, sourceLabels, timeAgo } from '../lib/format.js';
import { Button, SidebarMenuButton } from '@seferdesign/ui';

// How long without a sync before the sidebar says so: well past the slowest timed sync.
const staleAfter = 2 * 60 * 60 * 1000;

/** Refreshes every source (or one), then reloads the page's data. `sidebar` renders it as a sidebar menu item. */
export default function SyncButton({ source, label = 'Sync', variant = 'outline' }) {
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  // How the last sync went, for the sidebar's button: when it finished, and which sources are failing. Read again on each page
  // and every minute while the tab is in view (and on coming back to it), so it is never long out of date. The button works without it.
  const [runs, setRuns] = useState(null);
  const watching = variant === 'sidebar';
  const load = useCallback(() => apiFetch('/sync').then(setRuns, () => {}), []);
  useEffect(() => {
    if (!watching) return undefined;
    load();
    const look = () => { if (document.visibilityState === 'visible') load(); };
    const timer = setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [watching, load, pathname]);
  const lastSync = runs?.map((run) => run.finished_at).filter(Boolean).sort().at(-1);
  const failing = runs?.filter((run) => run.finished_at && !run.ok) ?? [];

  const stale = Boolean(lastSync) && Date.now() - Date.parse(lastSync) > staleAfter;

  // A failing source opens where it is put right: the account that needs reconnecting, else the source's page.
  const [fix, setFix] = useState(null);
  const broken = failing[0]?.source;
  useEffect(() => {
    if (!watching || !broken) return undefined;
    let live = true;
    apiFetch('/accounts').then((data) => {
      const account = data?.accounts?.find((item) => item.provider === broken && accountState(item) === 'needs_reconnect');
      if (live) setFix(account ? `/connections/accounts/${account.id}` : `/connections/sources/${broken}`);
    }, () => { if (live) setFix(`/connections/sources/${broken}`); });
    return () => { live = false; };
  }, [watching, broken]);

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
    // Like the Mac sidebar: nothing while the sources are fine. A sync under way, one that failed or one long overdue says so, and a click syncs.
    if (!busy && !failing.length && !stale) return null;
    const text = busy ? 'Syncing…' : failing.length === 1 ? `${sourceLabels[broken] || broken} sync failed` : failing.length ? 'Sync problem' : `Last synced ${timeAgo(lastSync)}`;
    if (failing.length && !busy) {
      return (
        <SidebarMenuButton asChild size="sm" tooltip={status} className="text-muted-foreground">
          <Link href={fix || `/connections/sources/${broken}`}>
            <span className="relative flex size-4 shrink-0 items-center justify-center">
              <TriangleAlert className="size-3 text-warning" aria-hidden="true" />
            </span>
            <span>{text}</span>
          </Link>
        </SidebarMenuButton>
      );
    }
    return (
      <SidebarMenuButton type="button" size="sm" tooltip={busy ? 'Syncing…' : status} onClick={sync} disabled={busy} aria-busy={busy} aria-label={busy ? 'Syncing' : status} className="text-muted-foreground">
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <RefreshCw className={busy ? 'size-3 animate-spin text-info' : 'size-3'} aria-hidden="true" />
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
