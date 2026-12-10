'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels } from '../lib/format.js';
import { Button } from './ui/button.js';
import { SidebarMenuButton } from './ui/sidebar.js';

/** Refreshes every source (or one), then reloads the page's data. `sidebar` renders it as a sidebar menu item. */
export default function SyncButton({ source, label = 'Sync', variant = 'outline' }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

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
    } catch (error) {
      toast.error('Sync failed', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  if (variant === 'sidebar') {
    return (
      <SidebarMenuButton type="button" tooltip={busy ? 'Syncing…' : 'Sync all sources'} onClick={sync} disabled={busy} aria-busy={busy}>
        <RefreshCw className={busy ? 'animate-spin text-info' : undefined} aria-hidden="true" />
        <span>{busy ? 'Syncing…' : label}</span>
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
