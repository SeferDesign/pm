'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, UserRoundPlus } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { clientColor, sourceLabels, timeAgo } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { Button } from './ui/button.js';

/** Tasks someone else put on your list and you have not yet said you have seen: who assigned each, and a button to say so. */
export default function AssignedToYou({ tasks, heading = true }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  if (!tasks?.length) return null;

  async function seen(task) {
    setBusy(task.id);
    setError('');
    try {
      await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: { assignment_seen: true } });
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="grid gap-3" aria-label="Assigned to you">
      {heading ? (
        <div className="section-heading">
          <h2 className="flex items-center gap-2"><UserRoundPlus className="size-4 text-info" aria-hidden="true" />Assigned to you</h2>
          <span className="section-note">{tasks.length}</span>
        </div>
      ) : null}
      {heading ? null : tasks.map((task) => (
        <div key={task.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm">
          <UserRoundPlus className="size-4 text-info" aria-hidden="true" />
          <span className="font-medium">{task.assigned_by ? `Assigned by ${task.assigned_by}` : 'Assigned to you'}</span>
          {task.assigned_at ? <span className="text-muted-foreground">{timeAgo(task.assigned_at)}</span> : null}
          <Button type="button" variant="outline" size="sm" className="ml-auto" disabled={busy === task.id} onClick={() => seen(task)}>
            <Check aria-hidden="true" />Got it
          </Button>
        </div>
      ))}
      <ul className="task-list" hidden={!heading}>
        {heading ? tasks.map((task) => (
          <li key={task.id} className="task-row">
            <BrandIcon source={task.source} className="size-4" />
            <div className="grid min-w-0 flex-1 gap-0.5">
              <Link href={`/tasks/${task.id}`} className="task-title hover:underline">{task.title}</Link>
              <div className="task-meta">
                <span className="font-medium text-foreground">{task.assigned_by ? `Assigned by ${task.assigned_by}` : 'Assigned to you'}</span>
                {task.assigned_at ? <span>{timeAgo(task.assigned_at)}</span> : null}
                <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full" style={{ backgroundColor: clientColor(task) }} aria-hidden="true" />{task.client_name}</span>
                {task.project_name ? <span>{task.project_name}</span> : null}
                <span>{sourceLabels[task.source] || task.source} {task.external_id}</span>
              </div>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy === task.id} onClick={() => seen(task)}>
              <Check aria-hidden="true" />Got it
            </Button>
          </li>
        )) : null}
      </ul>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </section>
  );
}
