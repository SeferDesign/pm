'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels } from '../lib/format.js';
import { Button } from './ui/button.js';

/** Refreshes every source (or one), then reloads the page's data. */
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

  return (
    <Button type="button" variant={variant} size="sm" onClick={sync} disabled={busy}>
      <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
      {busy ? 'Syncing…' : label}
    </Button>
  );
}
