'use client';

import { useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { addDays } from '../lib/schedule.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { ColorDot } from './RichSelect.js';

/**
 * Tasks with a plan, or that are under way, and no due date: each takes one here, set at its source through the same batch call the
 * Tasks page uses. A task that is given a day leaves the list; one the source refuses stays, with why.
 */
export default function NoDueDateList({ tasks, week }) {
  const [days, setDays] = useState({});
  const [gone, setGone] = useState([]);
  const [problems, setProblems] = useState({});
  const [busy, setBusy] = useState(null);
  const shown = tasks.filter((task) => !gone.includes(task.id));
  if (!shown.length) return <p className="rounded-lg border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">{tasks.length ? 'Every one has a due date now.' : 'Everything planned or under way has a due date.'}</p>;

  async function set(task) {
    const day = days[task.id] || task.planned_for || week.end;
    setBusy(task.id);
    try {
      const answer = await apiFetch('/tasks/batch', { method: 'POST', body: { ids: [task.id], action: 'due', due_date: day } });
      const result = answer.results[0];
      if (result.ok) { setGone((list) => [...list, task.id]); toast.success(`Due ${day}: ${task.title}`); } else setProblems((list) => ({ ...list, [task.id]: result.error }));
    } catch (failure) {
      setProblems((list) => ({ ...list, [task.id]: failure.message }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="grid gap-2" data-testid="no-due-date">
      {shown.map((task) => (
        <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-card px-3 py-2 text-sm">
          <div className="min-w-0 flex-1 basis-60">
            <Link href={`/tasks/${task.id}`} className="font-medium hover:underline">{task.title}</Link>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><ColorDot color={task.client_color} />{[task.client_name, task.project_name].filter(Boolean).join(' / ')}{task.planned_for ? ` · planned ${task.planned_for}` : ''}</div>
            {problems[task.id] ? <p className="text-xs text-danger" role="alert">{problems[task.id]}</p> : null}
          </div>
          <Input type="date" aria-label={`Due date for ${task.title}`} className="h-8 w-40" min={week.start} value={days[task.id] || task.planned_for || addDays(week.end, 0)} onChange={(event) => setDays((list) => ({ ...list, [task.id]: event.target.value }))} />
          <Button type="button" size="sm" variant="outline" disabled={busy === task.id} onClick={() => set(task)}>Set due date</Button>
        </li>
      ))}
    </ul>
  );
}
