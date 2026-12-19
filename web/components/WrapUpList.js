'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronRight, GitMerge, PackageCheck, SkipForward, Square, SquareCheck } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { plural, timeAgo, today } from '../lib/format.js';
import { bulkWrapSummary } from '../lib/wrap-up.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Spinner } from './ui/spinner.js';

/**
 * The tasks whose pull request merged and that are not wrapped up yet, newest merge first: `items` are `{ task, merged_at, can_finish }` (the
 * Needs Me section and the Wrap up page's list). Each row can be wrapped up or skipped where it stands: *Wrap up* marks the task done (where
 * pm can) and records it with nothing said, *Skip* takes it off the list. *Details* opens the Wrap up page for it, for a note and a line to the client.
 * With more than one row, each has a box and a bar above the list wraps up or skips the ones ticked, or all of them while none is (SDC-278).
 */
export default function WrapUpList({ items }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [gone, setGone] = useState([]);
  const [picked, setPicked] = useState([]);
  const [bulk, setBulk] = useState(false);
  const shown = items.filter(({ task }) => !gone.includes(task.id));
  const chosen = shown.filter(({ task }) => picked.includes(task.id));
  // The bar's buttons act on the ticked rows, or on every row while none is ticked.
  const targets = chosen.length ? chosen : shown;
  const everyone = !chosen.length;

  /** One task wrapped up or skipped: the answer, or a thrown error. */
  async function post(item, skip) {
    const { task } = item;
    const body = skip ? { skip: true } : { mark_done: item.can_finish && task.state !== 'done' };
    return apiFetch(`/tasks/${task.id}/wrap-up`, { method: 'POST', body: { ...body, today: today() } });
  }

  async function send(item, skip) {
    const { task } = item;
    setBusy(task.id);
    try {
      const answer = await post(item, skip);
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

  /** Every task in `targets`, one after the other (each marks its task done at its source), then one message for the lot. */
  async function sendAll(skip) {
    if (!skip && !window.confirm(`Wrap up ${everyone ? 'all ' : ''}${plural(targets.length, 'task')}? Each one that is not done is marked done at its source (GitHub, ClickUp, Linear or Jira), where others will see it. Nothing is said about what shipped.`)) return;
    setBulk(true);
    const results = [];
    const finished = [];
    for (const item of targets) {
      try {
        const answer = await post(item, skip);
        finished.push(item.task.id);
        results.push({ task: item.task, notDone: !skip && answer.steps?.done && !answer.steps.done.ok ? answer.steps.done.error : null });
      } catch (error) {
        results.push({ task: item.task, error: error.message });
      }
    }
    setGone((ids) => [...ids, ...finished]);
    setPicked([]);
    const { level, text, detail } = bulkWrapSummary(results, skip);
    toast[level](text, { description: detail });
    setBulk(false);
    router.refresh();
  }

  const toggle = (id) => setPicked((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));
  const allPicked = shown.length > 0 && chosen.length === shown.length;
  const Box = allPicked ? SquareCheck : Square;

  return (
    <>
      {shown.length > 1 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm" role="group" aria-label="Wrap up several at once">
          <Button type="button" size="sm" variant="ghost" disabled={bulk} aria-pressed={allPicked} onClick={() => setPicked(allPicked ? [] : shown.map(({ task }) => task.id))}>
            <Box aria-hidden="true" /> {allPicked ? 'Select none' : 'Select all'}
          </Button>
          <span className="text-muted-foreground" aria-live="polite">{chosen.length ? `${chosen.length} selected` : `${shown.length} to wrap up`}</span>
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <Button type="button" size="sm" disabled={bulk} onClick={() => sendAll(false)} title="Mark each done where pm can and wrap it up, with nothing said">
              {bulk ? <Spinner /> : <PackageCheck aria-hidden="true" />} {everyone ? 'Wrap up all' : `Wrap up ${chosen.length}`}
            </Button>
            <Button type="button" size="sm" variant="ghost" disabled={bulk} onClick={() => sendAll(true)} title="Take them off this list, with nothing said">
              <SkipForward aria-hidden="true" /> {everyone ? 'Skip all' : `Skip ${chosen.length}`}
            </Button>
          </div>
        </div>
      ) : null}
      <ul className="task-list">
        {shown.map((item) => {
          const { task, merged_at: mergedAt } = item;
          const working = busy === task.id || bulk;
          return (
            <li key={task.id} className="task-row">
              <div className="flex shrink-0 items-center gap-3">
                {shown.length > 1 ? (
                  <input type="checkbox" className="size-4 cursor-pointer accent-primary" checked={picked.includes(task.id)} disabled={bulk} onChange={() => toggle(task.id)} aria-label={`Select ${task.title}`} />
                ) : null}
                <GitMerge className="size-4 shrink-0 text-info" aria-hidden="true" />
              </div>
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
    </>
  );
}
