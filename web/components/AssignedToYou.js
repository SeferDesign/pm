'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, UserRoundPlus } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo } from '../lib/format.js';
import { Button } from '@seferdesign/ui';

/** On a task someone else put on your list, until you say you have seen it: who assigned it, when, and a button to say so. */
export default function AssignedToYou({ task }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!task?.assigned_at || task.assigned_ack_at || task.state === 'done') return null;

  async function seen() {
    setBusy(true);
    setError('');
    try {
      await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: { assignment_seen: true } });
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm">
        <UserRoundPlus className="size-4 text-info" aria-hidden="true" />
        <span className="font-medium">{task.assigned_by ? `Assigned by ${task.assigned_by}` : 'Assigned to you'}</span>
        <span className="text-muted-foreground">{timeAgo(task.assigned_at)}</span>
        <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={busy} onClick={seen}>
          <Check aria-hidden="true" />Got it
        </Button>
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
