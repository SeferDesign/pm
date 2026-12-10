'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarPlus, Circle, CircleCheck, CircleDot, Clipboard, Code, MoreHorizontal, Repeat, Rocket, Star, SquareTerminal } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { appLink, canChangeDueDate, linkTarget, sourceLabels, sourceUrl, taskDates, today } from '../lib/format.js';
import { copyPrompt, launch } from '../lib/launch.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import PullRequestStanding from './PullRequestStanding.js';
import BrandIcon from './BrandIcon.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import LaunchDialog from './LaunchDialog.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from './ui/dropdown-menu.js';

export function SourceBadge({ task }) {
  return (
    <span className="inline-flex items-center gap-1">
      <BrandIcon source={task.source} className="size-3" />
      {sourceLabels[task.source] || task.source}{task.kind === 'pr' ? ' pull request' : ''}
    </span>
  );
}

/**
 * The circle cycles open → in progress → done. GitHub, ClickUp and Linear tasks change at the source (starting one also assigns it to you). Pull requests only show their state.
 */
function StateButton({ task, onChange }) {
  const Icon = task.state === 'done' ? CircleCheck : task.state === 'active' ? CircleDot : Circle;
  const color = task.state === 'done' ? 'text-success' : task.state === 'active' ? 'text-info' : 'text-muted-foreground';
  const next = task.state === 'open' ? 'in_progress' : task.state === 'active' ? 'done' : 'open';
  if (task.kind === 'pr') {
    return <Icon className={`size-4 shrink-0 ${color}`} aria-label={task.state === 'active' ? 'In progress' : task.state} />;
  }
  return (
    <button type="button" className="shrink-0 rounded-full" onClick={() => onChange({ status: next })}
      aria-label={`Mark ${next.replace('_', ' ')}`} title={`Mark ${next.replace('_', ' ')}`}>
      <Icon className={`size-4 ${color}`} aria-hidden="true" />
    </button>
  );
}

const threadBadges = {
  needs_you: { variant: 'warning', text: 'Agent needs you' },
  working: { variant: 'info', text: 'Agent working' },
  idle: { variant: 'outline', text: 'Thread open' }
};

/** What the agent is doing on a task, and its pull request: both link to where you would go next. */
function Progress({ task }) {
  const badge = threadBadges[task.thread_status];
  return (
    <>
      {badge ? (
        <a href={task.thread_link ? appLink(task.thread_link) : undefined} title="Open the T3 thread">
          <Badge variant={badge.variant} className="px-1.5 py-0 text-[11px]">{badge.text}</Badge>
        </a>
      ) : null}
      {task.pr_count ? (
        <a href={task.pr_url || undefined} {...linkTarget(task.pr_url)} className="inline-flex items-center gap-1 hover:text-foreground">
          <BrandIcon source="github" className="size-3" />{task.pr_count > 1 ? `${task.pr_count} pull requests` : 'Pull request open'}
        </a>
      ) : null}
      <PullRequestStanding status={task.pr_status} problemsOnly />
    </>
  );
}

/** Plan a task for a day (pm keeps it; nothing changes at the source), or take it off the plan. */
export function PlanMenu({ task, onPlan }) {
  const now = today();
  const options = [['Today', now], ['Tomorrow', addDays(now, 1)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Plan for a day" title={task.planned_for ? `Planned for ${task.planned_for}` : 'Plan for a day'}>
          <CalendarPlus className={task.planned_for ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map(([label, day]) => <DropdownMenuItem key={label} onSelect={() => onPlan(day)}>{label}</DropdownMenuItem>)}
        <DropdownMenuItem onSelect={(event) => { event.preventDefault(); }} className="p-0">
          <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
            Pick a day
            <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={now} defaultValue={task.planned_for || ''}
              onChange={(event) => event.target.value && onPlan(event.target.value)} />
          </label>
        </DropdownMenuItem>
        {task.planned_for ? <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onPlan(null)}>Clear the plan</DropdownMenuItem></> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Change a task's due date at its source (ClickUp, Linear or Jira), or clear it. */
export function DueMenu({ task, onChange }) {
  const now = today();
  const options = [['Today', now], ['Tomorrow', addDays(now, 1)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Change the due date" title={task.due_date ? `Due ${task.due_date}` : 'Set a due date'}>
          <CalendarClock className={task.due_date ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map(([label, day]) => <DropdownMenuItem key={label} onSelect={() => onChange(day)}>{label}</DropdownMenuItem>)}
        <DropdownMenuItem onSelect={(event) => { event.preventDefault(); }} className="p-0">
          <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
            Pick a day
            <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" defaultValue={task.due_date || ''} aria-label="Due date"
              onChange={(event) => event.target.value && onChange(event.target.value)} />
          </label>
        </DropdownMenuItem>
        {task.due_date ? <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => onChange(null)}>Remove the due date</DropdownMenuItem></> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** `depth` indents a subtask under its parent; a subtask shown on its own says what it is part of instead. */
export function TaskRow({ task, links, showClient = true, showProject = true, depth = 0 }) {
  const router = useRouter();
  const [current, setCurrent] = useState(task);
  const [editing, setEditing] = useState(false);
  const canLaunch = Boolean(current.project_repos?.length);
  const repos = current.project_repos;
  const hasThread = Boolean(current.thread_status);

  async function change(body, { undoable = true } = {}) {
    const before = { open: 'open', active: 'in_progress', done: 'done' }[current.state];
    try {
      const updated = await apiFetch(`/tasks/${current.id}`, { method: 'PATCH', body });
      if (updated.deleted) toast.info('That task is no longer at its source');
      else setCurrent((previous) => ({ ...previous, ...updated }));
      // A change made in GitHub, ClickUp or Linear says what it did, and can be taken back.
      if (updated.message) {
        toast.success(updated.message, undoable && body.status && before !== body.status
          ? { action: { label: 'Undo', onClick: () => change({ status: before }, { undoable: false }) } }
          : undefined);
      }
      router.refresh();
    } catch (error) {
      toast.error('Could not update the task', { description: error.message });
    }
  }

  return (
    <li className="task-row" style={depth ? { paddingLeft: `${1 + depth * 1.75}rem` } : undefined}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="pt-0.5"><StateButton task={current} onChange={change} /></div>
        <div className="min-w-0">
          <Link href={`/tasks/${current.id}`} className={`task-title hover:underline ${current.state === 'done' ? 'text-muted-foreground line-through' : ''}`}>
            {current.title}
          </Link>
          <div className="task-meta">
            {showClient && current.client_slug ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
            {showProject && current.project_id ? <ProjectPill id={current.project_id} name={current.project_name} /> : null}
            <SourceBadge task={current} />
            {!depth && current.parent_title ? (
              current.parent_id
                ? <Link href={`/tasks/${current.parent_id}`} className="hover:text-foreground">Part of {current.parent_title}</Link>
                : <span>Part of {current.parent_title}</span>
            ) : null}
            {current.recurring ? <span title={current.recurring_label ? `Repeats: ${current.recurring_label}` : 'Repeats on a schedule'} className="inline-flex items-center gap-1"><Repeat className="size-3" aria-hidden="true" />Recurring</span> : null}
            <Progress task={current} />
            {current.subtask_count ? <span>{current.subtask_count} open {current.subtask_count === 1 ? 'subtask' : 'subtasks'}</span> : null}
            {current.section ? <span>{current.section}</span> : null}
            {taskDates(current).map((date) => <span key={date.kind} className={date.kind === 'overdue' || date.kind === 'missed' ? 'font-medium text-danger' : date.kind === 'planned' ? 'text-foreground' : undefined}>{date.text}</span>)}
            {(current.labels || []).slice(0, 4).map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}
          </div>
        </div>
      </div>
      <div className="task-actions">
        <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => change({ focus: !current.focus })}
          aria-label={current.focus ? 'Remove from focus' : 'Add to focus'} title={current.focus ? 'Remove from focus' : 'Add to focus'}>
          <Star className={current.focus ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground'} aria-hidden="true" />
        </Button>
        <PlanMenu task={current} onPlan={(day) => change({ planned_for: day })} />
        {canChangeDueDate(current) ? <DueMenu task={current} onChange={(day) => change({ due_date: day })} /> : null}
        <Button type="button" variant="outline" size="sm" disabled={!canLaunch} onClick={() => launch({ taskId: current.id, action: 't3', repos, hasThread })}
          title={canLaunch ? 'Open the T3 thread for this task, or start one in a new worktree' : 'Set the project\'s repository folder to launch work'}>
          <Rocket aria-hidden="true" /> Start
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 't3', repos, hasThread })}><Rocket /> Open or start a T3 thread</DropdownMenuItem>
            <DropdownMenuItem disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 't3', newThread: true, repos })}><Rocket /> Start a new T3 thread</DropdownMenuItem>
            <DropdownMenuItem disabled={!canLaunch} onSelect={() => setEditing(true)}><Rocket /> Edit the prompt, then start…</DropdownMenuItem>
            <DropdownMenuItem disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 'rex', repos })}><SquareTerminal /> Open in Rex</DropdownMenuItem>
            <DropdownMenuItem disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 'editor', repos })}><Code /> Open repository in editor</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => copyPrompt(current.id)}><Clipboard /> Copy as prompt</DropdownMenuItem>
            <DropdownMenuSeparator />
            {current.url ? <DropdownMenuItem asChild><a href={sourceUrl(current, links)} {...linkTarget(sourceUrl(current, links))}><BrandIcon source={current.source} /> Open in {sourceLabels[current.source]}</a></DropdownMenuItem> : null}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <LaunchDialog taskId={current.id} open={editing} onOpenChange={setEditing} />
    </li>
  );
}

/**
 * The list order, with each subtask moved under its parent when the parent is in the list too: [{ task, depth }].
 * Subtasks whose parent isn't here (done, or not assigned to you) stay where they were.
 */
export function nestTasks(tasks) {
  const ids = new Set(tasks.map((task) => task.id));
  const children = new Map();
  for (const task of tasks) {
    if (task.parent_id && ids.has(task.parent_id)) children.set(task.parent_id, [...(children.get(task.parent_id) || []), task]);
  }
  const rows = [];
  const placed = new Set();
  const place = (task, depth) => {
    if (placed.has(task.id)) return;
    placed.add(task.id);
    rows.push({ task, depth });
    for (const child of children.get(task.id) || []) place(child, depth + 1);
  };
  for (const task of tasks) if (!(task.parent_id && ids.has(task.parent_id))) place(task, 0);
  // Anything left is in a loop of parents (shouldn't happen); show it flat rather than lose it.
  for (const task of tasks) place(task, 0);
  return rows;
}

export default function TaskList({ tasks, links, showClient, showProject, empty = 'Nothing here.' }) {
  if (!tasks?.length) return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="task-list">
      {nestTasks(tasks).map(({ task, depth }) => (
        <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} showClient={showClient} showProject={showProject} depth={depth} />
      ))}
    </ul>
  );
}
