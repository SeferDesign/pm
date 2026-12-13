'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarArrowDown, CalendarClock } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { plural } from '../lib/format.js';
import { buttonVariants, Button } from './ui/button.js';
import { cn } from '../lib/utils.js';

const why = { planned: 'Planned today', due: 'Due today', earlier: 'From earlier' };

/** What is still open from the day, each ticked to be planned for the next working day; Carry over moves only the day pm keeps for them. */
export default function WrapupCarry({ tasks, nextDay, nextDayLabel, nextPlan }) {
  const router = useRouter();
  const [chosen, setChosen] = useState(() => new Set(tasks.map((task) => task.id)));
  const [busy, setBusy] = useState(false);

  const toggle = (id) => setChosen((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function carry() {
    setBusy(true);
    try {
      const result = await apiFetch('/wrapup/carry', { method: 'POST', body: { task_ids: [...chosen], to: nextDay } });
      toast.success(`Planned ${plural(result.moved, 'task')} for ${nextDayLabel}`);
      router.refresh();
    } catch (failure) {
      toast.error(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Still open <span className="font-normal">{tasks.length}</span></h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Link href={`/plan?kind=day&date=${nextDay}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}><CalendarClock aria-hidden="true" />{nextPlan ? `Open ${nextDayLabel}'s plan` : `Plan ${nextDayLabel}`}</Link>
          <Button type="button" size="sm" disabled={busy || !chosen.size} onClick={carry}><CalendarArrowDown aria-hidden="true" />Carry {chosen.size} to {nextDayLabel}</Button>
        </div>
      </div>
      {tasks.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {tasks.map((task) => (
            <li key={task.id}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-2 text-sm">
                <input type="checkbox" className="size-4" checked={chosen.has(task.id)} onChange={() => toggle(task.id)} />
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <span className="hidden text-muted-foreground sm:inline">{[task.client_name, task.project_name].filter(Boolean).join(' / ')}</span>
                <span className={cn('text-xs', task.reason === 'earlier' ? 'text-danger' : 'text-muted-foreground')}>{why[task.reason]}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Nothing left over from today. Nice.</p>}
      <p className="text-xs text-muted-foreground">Carrying over only changes the day pm keeps for a task. Nothing changes at its source, and events already on your calendar stay as they are.</p>
    </section>
  );
}
