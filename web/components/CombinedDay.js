'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Clock, Utensils } from 'lucide-react';
import { blockLabel, blockProjectId } from '../lib/combined.js';
import { minutesOfLocal } from '../lib/plan.js';
import { clientColor, durationText, nowLocal } from '../lib/format.js';
import { isBirthday } from '../lib/birthday.js';
import BirthdayStrip from './BirthdayStrip.js';
import { EventRow } from './EventList.js';
import TaskRows from './TaskRows.js';
import { ColorDot } from '@seferdesign/ui';
import { Fold, useLeaving } from './useLeaving.js';
import { Clocked } from './Clocked.js';

/** A block of the plan: whose time it is ("Client - Project", linking to the project), for how long, and when. */
function BlockCell({ block, tasks }) {
  const label = blockLabel(block, tasks);
  const projectId = blockProjectId(tasks);
  const href = projectId ? `/projects/${projectId}` : block.task_id ? `/tasks/${block.task_id}` : null;
  // The block the clock is in is tinted (read after mounting, so the server's minute never disagrees with the browser's).
  const [now, setNow] = useState(null);
  useEffect(() => {
    setNow(nowLocal().slice(0, 16));
    const timer = setInterval(() => setNow(nowLocal().slice(0, 16)), 60_000);
    return () => clearInterval(timer);
  }, []);
  const isNow = now !== null && block.start_local <= now && now < block.end_local;
  return (
    <div className={`flex min-h-10 items-start justify-between gap-3 py-[7px] pl-4 pr-5 md:border-l md:border-border ${isNow ? 'bg-accent-soft' : 'bg-muted/40'}`}>
      <div className="min-w-0 pt-[3px] text-sm font-medium leading-snug [overflow-wrap:anywhere]">
        <ColorDot color={clientColor(tasks[0])} className="mr-1.5 inline-block" />
        {href ? <Link href={href} className="hover:underline">{label}</Link> : label}
        {isNow ? <span className="ml-2 rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground">Now</span> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
        <span>{durationText(block.minutes)}</span>
        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 font-medium text-foreground"><Clock className="size-3" aria-hidden="true" /><Clocked from={block.start_local} to={block.end_local} /></span>
      </div>
    </div>
  );
}

/**
 * The lunch the plan assumed: nothing on your calendar says lunch, so it keeps the time clear. Quiet, dashed as the plan's timeline draws it (the
 * dashes say it is assumed). When and for how long is yours to change, in the planning settings.
 */
function LunchRow({ lunch }) {
  return (
    <div className="px-2 py-1.5">
      <div className="flex min-h-9 items-center gap-3 rounded-md border border-dashed border-border px-2 text-sm text-muted-foreground" title="Kept clear because nothing on your calendar says lunch">
        <Utensils className="size-4 shrink-0" aria-hidden="true" />
        <span>Lunch</span>
        <Link href="/plan/settings" className="text-xs underline underline-offset-4 hover:text-foreground">Change</Link>
        <span className="ml-auto inline-flex items-center gap-1 text-xs"><Clock className="size-3" aria-hidden="true" /><Clocked from={lunch.start_local} to={lunch.end_local} /></span>
      </div>
    </div>
  );
}

/** A stretch of the day with nothing in it: a quiet line saying how long, at the height of one line whatever the time it stands for. */
function FreeRow({ free }) {
  const minutes = minutesOfLocal(free.end_local) - minutesOfLocal(free.start_local);
  return (
    <div className="flex min-h-7 items-center justify-end gap-2 px-5 py-1 text-xs text-muted-foreground/80">
      <span>Free {durationText(minutes)}</span>
      <span><Clocked from={free.start_local} to={free.end_local} /></span>
    </div>
  );
}

/** What identifies a row of the combined view while its tasks come and go. */
function rowKey(row) {
  if (row.kind === 'free') return `free-${row.free.start_local}`;
  if (row.kind === 'lunch') return 'lunch';
  if (row.kind === 'event') return `event-${row.event.key}`;
  return row.kind === 'task' ? `task-${row.task.id}` : `block-${row.block.id}`;
}

/**
 * Today's combined view: two equal columns, the day's tasks on the left and the plan's blocks on the right, each task beside its own
 * block, with the calendar's events across both (see `combinedRows`). A task shows no client or project here: the block says whose it is.
 */
export default function CombinedDay({ rows: all, day, links }) {
  // Birthdays are a small strip above the card, not rows in it.
  const birthdays = all.filter((row) => row.kind === 'event' && isBirthday(row.event)).map((row) => row.event);
  // Kept from render to render: useLeaving takes a new list as a change.
  const rows = useMemo(() => all.filter((row) => !(row.kind === 'event' && isBirthday(row.event))), [all]);
  // A task on its own (no block beside it) takes its whole row with it when it goes; one in a block leaves its block where it is.
  const shown = useLeaving(rows, { key: rowKey, tasks: (row) => (row.kind === 'task' ? [row.task.id] : []) });
  return (
    <section aria-label="Tasks and plan" className={birthdays.length ? 'grid gap-2' : undefined}>
      <BirthdayStrip events={birthdays} />
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {/* Which column is which: quiet, as a group's header is. */}
        <div className="hidden bg-muted/70 text-xs font-medium text-muted-foreground md:grid md:grid-cols-2" aria-hidden="true">
          <span className="px-5 py-1.5">Tasks</span>
          <span className="border-l border-border py-1.5 pl-4">Plan</span>
        </div>
        {shown.map(({ item: row, leaving }) => row.kind === 'free' ? (
          <FreeRow key={rowKey(row)} free={row.free} />
        ) : row.kind === 'lunch' ? (
          <LunchRow key={rowKey(row)} lunch={row.lunch} />
        ) : row.kind === 'event' ? (
          <ul key={rowKey(row)} className="task-list rounded-none border-0"><EventRow event={row.event} day={day} /></ul>
        ) : (
          <Fold key={rowKey(row)} leaving={leaving} className="grid md:grid-cols-2">
            <TaskRows tasks={row.kind === 'task' ? [row.task] : row.tasks} links={links} className="task-list rounded-none border-0" highlight compact showClient={false} showProject={false} />
            {row.kind === 'slot' ? <BlockCell block={row.block} tasks={row.tasks} /> : <div className="hidden bg-muted/40 md:block md:border-l md:border-border" aria-hidden="true" />}
          </Fold>
        ))}
      </div>
    </section>
  );
}
