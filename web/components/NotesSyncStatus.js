'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { notesSyncLine } from '../lib/notes-sync.js';
import { progressToast } from '../lib/progress.js';
import { cn } from '../lib/utils.js';
import { Button } from '@seferdesign/ui';

const dot = { ok: 'bg-success', warn: 'bg-warning', bad: 'bg-danger', idle: 'bg-muted-foreground' };

/**
 * How the notes are doing with the copy on your Mac (`~/.pm/notes`): in step, waiting for the next sync, failing, or not
 * kept at all because pm agent isn't running. "Sync now" asks the agent to sync straight away and shows what came of it.
 */
export default function NotesSyncStatus({ initial }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try { setStatus(await apiFetch('/notes/sync')); } catch { /* keeps what it shows */ }
  }, []);

  // The agent syncs within seconds of a change, so the line is worth keeping fresh while the page is open.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 10_000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function syncNow() {
    setBusy(true);
    try {
      const { id } = await apiFetch('/notes/sync', { method: 'POST' });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const launch = await apiFetch(`/launches/${id}`);
        if (launch.status === 'done') { toast.success(launch.message || 'Notes are in step.'); break; }
        if (launch.status === 'failed' || launch.status === 'expired') { toast.error('The sync failed', { description: launch.message || 'pm agent did not pick it up. Is it running?' }); break; }
        if (attempt === 29) progressToast('The sync is still waiting for pm agent');
      }
      await refresh();
      router.refresh();
    } catch (failure) {
      toast.error(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const line = notesSyncLine(status);
  const copies = status?.conflict_copies ?? 0;
  const skipped = status?.agent?.online ? status?.last?.skipped ?? [] : [];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm" role="status" aria-live="polite">
      <span className={cn('size-2 shrink-0 rounded-full', dot[line.tone])} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        {line.text}
        {copies ? <span className="text-warning"> {copies} conflict {copies === 1 ? 'copy' : 'copies'} to merge: pm kept its version and your Mac&apos;s beside it.</span> : null}
        {skipped.length ? (
          <ul className="mt-1.5 grid gap-0.5 text-xs text-muted-foreground">
            {skipped.map((item) => <li key={item.path}><span className="font-mono text-foreground">{item.path}</span>: {item.reason}</li>)}
          </ul>
        ) : null}
      </span>
      <Button type="button" size="sm" variant="outline" onClick={syncNow} disabled={busy || !status?.agent?.online} title={status?.agent?.online ? 'Ask pm agent to sync the notes now' : 'pm agent is not running on your Mac'}>
        <RefreshCw className={busy ? 'animate-spin' : undefined} aria-hidden="true" />
        {busy ? 'Syncing…' : 'Sync now'}
      </Button>
    </div>
  );
}
