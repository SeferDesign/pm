'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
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
  const lastSync = runs?.map((run) => run.finished_at).filter(Boolean).sort().at(-1);
  const failing = runs?.filter((run) => run.finished_at && !run.ok) ?? [];

  async function sync() {
    setBusy(true);
    try {
      const results = await apiFetch('/sync', { method: 'POST', body: source ? { source } : {} });
      const failed = Object.entries(results).filter(([, result]) => !result.ok);
      const total = Object.values(results).reduce((sum, result) => sum + (result.count || 0), 0);
      if (failed.length) {
        toast.warning(`Synced ${total} tasks, with problems`, { description: failed.map(([name, result]) => `${sourceLabels[name]}: ${result.message}`).join('\n') });
      } else {
        toast.success(`Synced ${total} tasks`);
      }
      router.refresh();
      if (watching) load();
    } catch (error) {
      toast.error('Sync failed', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  const status = runs
    ? `Sync all sources. Last synced ${timeAgo(lastSync)}${failing.length ? `; ${plural(failing.length, 'source')} with problems (${failing.map((run) => sourceLabels[run.source] || run.source).join(', ')})` : ''}.`
    : 'Sync all sources';

  if (variant === 'sidebar') {
    return (
      <SidebarMenuButton type="button" tooltip={busy ? 'Syncing…' : status} onClick={sync} disabled={busy} aria-busy={busy}>
        <span className="relative">
          <RefreshCw className={busy ? 'animate-spin text-info' : undefined} aria-hidden="true" />
          {failing.length && !busy ? <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-sidebar" aria-hidden="true" /> : null}
        </span>
        <span>{busy ? 'Syncing…' : label}</span>
        {runs ? <span className="sr-only">{status}</span> : null}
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
