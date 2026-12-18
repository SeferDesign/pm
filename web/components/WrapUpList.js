'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, GitMerge, PackageCheck, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo, today } from '../lib/format.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Spinner } from './ui/spinner.js';

/**
 * The tasks whose pull request merged and that are not wrapped up yet, newest merge first: `items` are `{ task, merged_at, can_finish }` (the
 * Needs Me section and the Wrap up page's list). Each row can be wrapped up or skipped where it stands: *Wrap up* marks the task done (where
 * pm can) and records it with nothing said, *Skip* takes it off the list. *Details* opens the Wrap up page for it, for a note and a line to the client.
 */
export default function WrapUpList({ items }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [gone, setGone] = useState([]);

  async function send(item, skip) {
    const { task } = item;
    setBusy(task.id);
    try {
      const body = skip ? { skip: true } : { mark_done: item.can_finish && task.state !== 'done' };
      const answer = await apiFetch(`/tasks/${task.id}/wrap-up`, { method: 'POST', body: { ...body, today: today() } });
      setGone((ids) => [...ids, task.id]);
      if (skip) toast(`Skipped “${task.title}”`);
      else if (answer.steps?.done && !answer.steps.done.ok) toast.warning(`Wrapped up “${task.title}”, but it is not done`, { description: answer.steps.done.error });
      else toast.success(`Wrapped up “${task.title}”`, { description: answer.unblocked?.length ? `Now unblocked: ${answer.unblocked.map((next) => next.title).join(', ')}` : undefined });
      router.refresh();
    } catch (error) {
      toast.error(skip ? 'Could not skip that' : 'Could not wrap that up', { description: error.message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="task-list">
      {items.filter(({ task }) => !gone.includes(task.id)).map((item) => {
        const { task, merged_at: mergedAt } = item;
        const working = busy === task.id;
        return (
          <li key={task.id} className="task-row">
            <GitMerge className="size-4 shrink-0 text-info" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <Link href={`/tasks/${task.id}`} className="task-title hover:underline">{task.title}</Link>
              <div className="task-meta">
                <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal text-info">Merged {mergedAt ? timeAgo(mergedAt) : ''}</Badge>
                {task.state === 'done' ? <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Done</Badge> : null}
                {task.client_name ? <span>{task.client_name}</span> : null}
                {task.project_name ? <span>{task.project_name}</span> : null}
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
              <Button type="button" size="sm" disabled={working} onClick={() => send(item, false)} aria-label={`Wrap up ${task.title}`}
                title={item.can_finish && task.state !== 'done' ? 'Mark it done and wrap it up, with nothing said' : 'Wrap it up, with nothing said'}>
                {working ? <Spinner /> : <PackageCheck aria-hidden="true" />} Wrap up
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => send(item, true)} aria-label={`Skip ${task.title}`} title="Take it off this list, with nothing said">
                <SkipForward aria-hidden="true" /> Skip
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link href={`/workflows/wrap-up?task=${task.id}`} aria-label={`Details of wrapping up ${task.title}`} title="Add what shipped and a line for the client">Details <ChevronRight aria-hidden="true" /></Link>
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
