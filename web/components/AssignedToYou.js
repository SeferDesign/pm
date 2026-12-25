'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, UserRoundPlus } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo } from '../lib/format.js';
import { Button } from '@seferdesign/ui';

const unseen = (task) => Boolean(task?.assigned_at) && !task.assigned_ack_at && task.state !== 'done';

/** Saying you have seen that a task was put on your list, and what went wrong if pm could not record it. */
function useSeen(task) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
  return { busy, error, seen };
}

/** "Got it" in a task's row (Needs Me): the same as the card on the task's page. */
export function GotIt({ task }) {
  const { busy, error, seen } = useSeen(task);
  if (!unseen(task)) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-xs" disabled={busy} onClick={seen}>
        <Check aria-hidden="true" />Got it
      </Button>
      {error ? <span role="alert" className="text-danger">{error}</span> : null}
    </>
  );
}

/** On a task's page, when someone else put it on your list and until you say you have seen it: who assigned it, when, and a button to say so. */
export default function AssignedToYou({ task }) {
  const { busy, error, seen } = useSeen(task);
  if (!unseen(task)) return null;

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
