'use client';

import Link from 'next/link';
import { Check, Moon, Play, Rocket } from 'lucide-react';
import { Button } from '@seferdesign/ui';
import { canChangeStatus, sourceLabels } from '../lib/format.js';
import { launch } from '../lib/launch.js';
import { dueText } from '../lib/next-task.js';
import { agentDateText } from '../lib/repeat.js';
import { estimateText } from '../lib/task-facts.js';
import { useClock } from './LocaleProvider.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import ScheduleMarks from './ScheduleMarks.js';
import { SnoozeDropdown } from './SnoozeMenu.js';
import { useTaskChange } from './TaskList.js';

/** Today's next task, as a card above the list: what it is, one line about it, and the few things to do with it. */
export default function NextTaskCard({ task, context }) {
  const { current, change, started } = useTaskChange(task);
  const clock = useClock();
  if (current.state === 'done' || current.hold === 'waiting') return null;
  const changeable = canChangeStatus(current);
  const active = current.state === 'active';
  const repos = current.project_repos;
  const hasThread = Boolean(current.thread_status);
  const due = dueText(current);
  const estimate = estimateText(current);
  return (
    <section aria-label="Next task" className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border border-divider bg-card p-4 inset-shadow-[0_1px_0_0_var(--edge-highlight)]">
      <div className="grid min-w-0 flex-1 basis-72 gap-0.5">
        <h2 className="text-lg font-semibold leading-snug tracking-tight [overflow-wrap:anywhere]">
          <Link href={`/tasks/${current.id}`} className="hover:underline">{current.title}</Link>
        </h2>
        <div className="flex min-w-0 flex-wrap items-center gap-3 text-sm text-muted-foreground [&_[data-slot=badge]]:border-0! [&_[data-slot=badge]]:bg-transparent! [&_[data-slot=badge]]:p-0!">
          {current.client_slug ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
          {current.project_id ? <ProjectPill id={current.project_id} name={current.project_name} /> : null}
          {due ? <span className={due.late ? 'text-danger' : undefined}>{agentDateText(current, due.text.replace(/^Due /, ''), clock)}</span> : null}
          {estimate ? <span title="Estimate"><span className="sr-only">Estimate </span>{estimate}</span> : null}
          <ScheduleMarks task={current} />
        </div>
        {context ? <p className="truncate text-sm text-muted-foreground">{context}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {changeable && !active ? <Button type="button" size="sm" onClick={() => change({ status: 'in_progress' })}><Play aria-hidden="true" /> Start</Button> : null}
        {changeable ? <Button type="button" size="sm" variant={active ? 'default' : 'secondary'} onClick={() => change({ status: 'done' })}><Check aria-hidden="true" /> Done</Button> : null}
        <SnoozeDropdown hint={`Snooze until… Only in pm: nothing changes in ${sourceLabels[current.source] || current.source}.`} current={current.snoozed_until}
          onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })}>
          <Button type="button" size="sm" variant="ghost"><Moon aria-hidden="true" /> Later</Button>
        </SnoozeDropdown>
        {repos?.length ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => launch({ taskId: current.id, repos, hasThread, onStarted: started })}>
            <Rocket aria-hidden="true" /> {hasThread ? 'Open agent' : 'Start agent'}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
