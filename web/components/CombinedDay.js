import Link from 'next/link';
import { Clock } from 'lucide-react';
import { blockLabel } from '../lib/combined.js';
import { durationText } from '../lib/format.js';
import { EventRow } from './EventList.js';
import { TaskRow } from './TaskList.js';
import { Clocked } from './Clocked.js';

/** The plan's status, as the Plan page says it. */
const statusText = { drafting: 'AI is planning', proposed: 'Proposed', locked: 'Booked' };

/** A block of the plan: whose time it is ("Client - Project"), for how long, and when. */
function BlockCell({ block, tasks }) {
  const label = blockLabel(block, tasks);
  return (
    <div className="flex min-h-14 items-start justify-between gap-3 bg-muted/40 px-4 py-4 md:border-l md:border-border">
      <div className="min-w-0 text-sm font-medium leading-snug [overflow-wrap:anywhere]">
        {block.task_id ? <Link href={`/tasks/${block.task_id}`} className="hover:underline">{label}</Link> : label}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <span>{durationText(block.minutes)}</span>
        <span className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 font-medium text-foreground"><Clock className="size-3" aria-hidden="true" /><Clocked from={block.start_local} to={block.end_local} /></span>
      </div>
    </div>
  );
}

/**
 * Today's combined view: two equal columns, the day's tasks on the left and the plan's blocks on the right, each task beside its own
 * block, with the calendar's events across both (see `combinedRows`). A task shows no client or project here: the block says whose it is.
 */
export default function CombinedDay({ rows, day, links, plan }) {
  return (
    <section className="grid gap-2" aria-label="Tasks and plan">
      <p className="text-sm text-muted-foreground">
        {statusText[plan.status] || 'Planned'}: {durationText(plan.blocks.reduce((sum, block) => sum + block.minutes, 0))} across {plan.blocks.length} {plan.blocks.length === 1 ? 'block' : 'blocks'}.{' '}
        <Link href={`/plan?date=${day}`} className="underline underline-offset-4">Open plan</Link>
      </p>
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {rows.map((row) => row.kind === 'event' ? (
          <ul key={`event-${row.event.key}`} className="task-list rounded-none border-0"><EventRow event={row.event} day={day} /></ul>
        ) : (
          <div key={row.kind === 'task' ? `task-${row.task.id}` : `block-${row.block.id}`} className="grid md:grid-cols-2">
            <ul className="task-list rounded-none border-0">
              {(row.kind === 'task' ? [row.task] : row.tasks).map((task) => <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} highlight compact showClient={false} showProject={false} />)}
            </ul>
            {row.kind === 'slot' ? <BlockCell block={row.block} tasks={row.tasks} /> : <div className="hidden bg-muted/40 md:block md:border-l md:border-border" aria-hidden="true" />}
          </div>
        ))}
      </div>
    </section>
  );
}
