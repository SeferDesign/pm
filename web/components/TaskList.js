'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarPlus, Check, ChevronDown, Circle, CircleCheck, CircleDot, CircleX, Clipboard, Code, FolderInput, Link2, MessageSquare, MoreHorizontal, Ban, Repeat, Rocket, RotateCcw, GitPullRequest, Target, SquareTerminal, Trash2, UserRound, Eye, Flag, GitBranch, Hourglass, Play, ListPlus, CornerDownRight, Clock, MessageSquareReply, Users, Folder, NotebookPen, Moon, ListChecks, Pencil, Search, SignalHigh, PackageCheck, Tags } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { taskWorkLeft } from '../lib/agent-runs.js';
import { appLink, assignedLabel, canChangeDueDate, canChangePriority, canChangeStatus, canDeleteTask, canEditDetails, canEditTitle, canHaveSubtasks, canMoveProject, asleep, dayWord, deleteWarning, formatDate, heldFor, linkTarget, shownState, sourceLabels, sourceUrl, stateLabels, taskDates, timeAgo, today } from '../lib/format.js';
import { canResearch, copyBranch, copyPrompt, copyTaskUrl, launch, research } from '../lib/launch.js';
import { importance, urgencyOf } from '../lib/agenda.js';
import { standing } from '../lib/pullrequest.js';
import { assigneesText, commentChip, estimateText, priorityLabel, priorityLevel, priorityName, progressChip } from '../lib/task-facts.js';
import { EstimateField } from './EstimateField.js';
import { ScheduleProperties } from './ScheduleFields.js';
import PullRequestLink from './PullRequestLink.js';
import { useListSelection } from './BulkBar.js';
import { markActed, useFold, useLeaving } from './useLeaving.js';
import { PriorityItems, PriorityMark, PriorityMenu } from './PriorityMenu.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { useTaskPreview } from './TaskPreview.js';
import BrandIcon from './BrandIcon.js';
import CopyButton from './CopyButton.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import LaunchDialog from './LaunchDialog.js';
import MoveDialog from './MoveDialog.js';
import { NewNoteDialog } from './NewNoteButton.js';
import NewTaskDialog from './NewTaskDialog.js';
import ParentDialog from './ParentDialog.js';
import ReplyOutcomes from './ReplyOutcomes.js';
import SnoozeMenu, { snoozedUntilBrief } from './SnoozeMenu.js';
import WaitingDialog from './WaitingDialog.js';
import EditTitleDialog from './EditTitleDialog.js';
import TaskDetailsDialog from './TaskDetailsDialog.js';
import { agentMarkOf } from './agentMark.js';
import WorkLeftBadge from './WorkLeftBadge.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Badge, Button } from '@seferdesign/ui';

export function SourceBadge({ task, plain }) {
  return (
    <span className="inline-flex items-center gap-1">
      <BrandIcon source={task.source} plain={plain} className="size-3" />
      {sourceLabels[task.source] || task.source}{task.kind === 'pr' ? ' pull request' : ''}
    </span>
  );
}

/**
 * What a row says about the work around a task, each only when it is true: its estimate, who it is assigned to and its latest comment (a waiting
 * task that was answered says "Reply from X" in the info tone, with its own icon, so it does not rest on colour).
 */
function TaskFacts({ task, detail = false }) {
  const estimate = estimateText(task);
  const assignees = assigneesText(task, { always: detail });
  const comment = commentChip(task);
  const progress = progressChip(task);
  return (
    <>
      {progress ? <span title={progress.title} className={`inline-flex items-center gap-1 ${progress.complete ? 'text-success' : ''}`}><ListChecks className="size-3" aria-hidden="true" />{progress.text}<span className="sr-only"> {progress.title}</span></span> : null}
      {estimate ? <span title="Estimate" className="inline-flex items-center gap-1"><Clock className="size-3" aria-hidden="true" /><span className="sr-only">Estimate </span>{estimate}</span> : null}
      {assignees ? <span title={`Assigned to ${(task.assignees || []).join(', ')}`} className="inline-flex items-center gap-1"><Users className="size-3" aria-hidden="true" /><span className="sr-only">Assigned to </span>{assignees}</span> : null}
      {comment ? (
        <span title={comment.title} className={`inline-flex items-center gap-1 ${comment.reply ? 'font-medium text-info' : ''}`}>
          {comment.reply ? <MessageSquareReply className="size-3" aria-hidden="true" /> : <MessageSquare className="size-3" aria-hidden="true" />}
          {comment.text ? <span>{comment.text}</span> : null}
          <span className="sr-only">{comment.title}</span>
        </span>
      ) : null}
    </>
  );
}

/**
 * The circle cycles open → in progress → done. GitHub, ClickUp and Linear tasks change at the source (starting one also assigns it to you). Pull requests only show their state.
 */
function StateButton({ task, onChange }) {
  const shown = shownState(task);
  const held = task.state !== 'done' ? task.hold : null;
  const snoozed = held === 'waiting' && Boolean(task.snoozed);
  const Icon = (snoozed ? Moon : held === 'waiting' ? Hourglass : held === 'in_review' ? Eye : { done: CircleCheck, dropped: CircleX, active: CircleDot }[shown]) || Circle;
  const color = snoozed ? 'text-info' : held === 'waiting' ? 'text-warning' : shown === 'done' ? 'text-success' : held ? 'text-info' : shown === 'active' ? 'text-warning' : 'text-muted-foreground';
  // Waiting goes back to work, in review goes to done; otherwise the circle cycles open, in progress, done.
  const next = held === 'waiting' ? 'in_progress' : held === 'in_review' ? 'done' : task.state === 'open' ? 'in_progress' : task.state === 'active' ? 'done' : 'open';
  if (snoozed) {
    // A snooze is pm's own: the circle wakes it, and nothing changes at the source.
    return (
      <button type="button" className="shrink-0 rounded-full" onClick={() => onChange({ snooze: null })} aria-label="Wake now" title="Wake now">
        <Icon className={`size-4 ${color}`} aria-hidden="true" />
      </button>
    );
  }
  if (task.kind === 'pr' || !canChangeStatus(task)) {
    return <Icon className={`size-4 shrink-0 ${color}`} aria-label={stateLabels[shown] || shown} />;
  }
  return (
    <button type="button" className="shrink-0 rounded-full" onClick={() => onChange({ status: next })}
      aria-label={`Mark ${next.replace('_', ' ')}`} title={`Mark ${next.replace('_', ' ')}`}>
      <Icon className={`size-4 ${color}`} aria-hidden="true" />
    </button>
  );
}

/** "Waiting on Dana · 3 days", "In review": the mark on a held task, with the follow-up day (red once it has come). */
export function HoldBadge({ task }) {
  if (!task.hold || task.state === 'done') return null;
  if (task.hold === 'in_review') {
    return <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info"><Eye className="size-3" aria-hidden="true" />In review{heldFor(task) ? ` · ${heldFor(task)}` : ''}</Badge>;
  }
  const due = task.snoozed_until ? Date.parse(task.snoozed_until) <= Date.now() : task.follow_up_on && task.follow_up_on <= today();
  if (task.snoozed) {
    // Set aside in pm until a day: its own mark and words, and nobody to wait on.
    return (
      <Badge variant="outline" className="h-auto max-w-full gap-1 whitespace-normal px-1.5 py-0 text-[11px] font-normal text-info" title="Snoozed in pm only: nothing changed at its source">
        <Moon className="size-3" aria-hidden="true" />{due ? 'Snooze ended' : `Snoozed until ${snoozedUntilBrief(task.follow_up_on, task.snoozed_until)}`}
      </Badge>
    );
  }
  const text = ['Waiting', task.hold_note ? `on ${task.hold_note}` : null].filter(Boolean).join(' ');
  return (
    <>
      <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-warning"><Hourglass className="size-3" aria-hidden="true" />{text}{heldFor(task) ? ` · ${heldFor(task)}` : ''}</Badge>
      {task.follow_up_on ? <span className={due ? 'font-medium text-danger' : undefined}>{due ? 'Follow up now' : `Follow up ${formatDate(task.follow_up_on)}`}</span> : null}
    </>
  );
}

/**
 * What the agent is doing on a task, and its pull request, as small icons that link to where you would go next (the agent in T3
 * Code, the pull request). A pull request's icon is red when its checks or review need attention and green when it is approved or
 * passing; the full standing is its tooltip. On a task's own page (`detail`) they are named in words as well.
 */
function Progress({ task, detail = false, agent = true, pullRequest = true }) {
  const mark = agent ? agentMarkOf(task) : null;
  const left = agent ? taskWorkLeft(task) : null;
  const { all, problems } = standing(task.pr_status);
  const hasPr = pullRequest && (task.pr_count || task.pr_status);
  const prText = [task.pr_count > 1 ? `${task.pr_count} pull requests` : 'Pull request open', ...all.map((item) => item.text)].join(' · ');
  const prColor = problems.length ? 'text-danger' : all.some((item) => item.tone === 'good') && !all.some((item) => item.tone === 'plain') ? 'text-success' : 'text-muted-foreground';
  return (
    <>
      {mark ? (
        <a href={task.thread_link ? appLink(task.thread_link) : undefined} title={`${mark.text}${mark.hint ? `, ${mark.hint}` : ''}: open it in T3 Code`} aria-label={mark.text} className={`inline-flex items-center gap-1 ${mark.color}`}>
          {mark.badge && !detail
            ? <Badge variant="outline" className={`gap-1 px-1.5 py-0 text-[11px] font-normal ${mark.color}`}><mark.Icon className="size-3" aria-hidden="true" />{mark.text}</Badge>
            : <><mark.Icon className="size-3.5" aria-hidden="true" />{detail ? mark.text : null}</>}
        </a>
      ) : null}
      {left ? <WorkLeftBadge left={left} /> : null}
      {hasPr ? (
        <PullRequestLink task={task} url={task.kind === 'pr' ? task.url : task.pr_url} title={prText} aria-label={prText} className={`inline-flex items-center gap-1 hover:text-foreground ${prColor}`}>
          <GitPullRequest className="size-3.5" aria-hidden="true" />{detail ? prText : null}
        </PullRequestLink>
      ) : null}
    </>
  );
}

/** The look of a field on a task's own page that opens a menu: the name, its value and a chevron, so it reads as something to change. */
function FieldButton({ label, value, tone, empty, title, bare = false, ...props }) {
  const tones = { warning: 'border-warning/50 bg-warning-soft text-warning hover:bg-warning-soft', danger: 'border-danger/50 bg-danger-soft text-danger hover:bg-danger-soft' };
  // `bare` (a row of the properties list, which names the field itself): no outline and no name, only the value and the chevron.
  if (bare) {
    return (
      <Button type="button" variant="ghost" size="sm" title={title} className={`-ml-2 h-7 px-2 ${empty ? 'text-muted-foreground' : tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : ''}`} {...props}>
        <span className="font-normal">{value}</span>
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </Button>
    );
  }
  return (
    <Button type="button" variant="outline" size="sm" title={title} className={empty ? 'border-dashed text-muted-foreground' : tones[tone]} {...props}>
      <span className={tone ? 'font-normal opacity-80' : 'font-normal text-muted-foreground'}>{label}</span>
      <span className="font-medium">{value}</span>
      <ChevronDown className="opacity-60" aria-hidden="true" />
    </Button>
  );
}

/** Plan a task for a day (pm keeps it; nothing changes at the source), or take it off the plan. `withDate` (a task's own page) shows the day as a field. */
export function PlanMenu({ task, onPlan, withDate = false, bare = false }) {
  const now = today();
  const options = [['Today', now], ['Tomorrow', addDays(now, 1)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];
  const missed = Boolean(task.planned_for) && task.planned_for < now && task.state !== 'done';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {withDate ? (
          <FieldButton bare={bare} label="Planned" value={task.planned_for ? `${dayWord(task.planned_for)}${missed ? ' · missed' : ''}` : 'Not planned'} empty={!task.planned_for} tone={missed ? 'danger' : undefined}
            aria-label={task.planned_for ? `Planned for ${task.planned_for}. Change the plan` : 'Plan for a day'} title="Plan this task for a day (only in pm)" />
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Plan for a day" title={task.planned_for ? `Planned for ${task.planned_for}` : 'Plan for a day'}>
            <CalendarPlus className={task.planned_for ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[[
          ...options.map(([label, day]) => <DropdownMenuItem key={label} onSelect={() => onPlan(day)}>{label}</DropdownMenuItem>),
          <DropdownMenuItem key="pick" onSelect={(event) => { event.preventDefault(); }} className="p-0">
            <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
              Pick a day
              <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={now} defaultValue={task.planned_for || ''}
                onChange={(event) => event.target.value && onPlan(event.target.value)} />
            </label>
          </DropdownMenuItem>
        ], [task.planned_for ? <DropdownMenuItem key="clear" onSelect={() => onPlan(null)}>Clear the plan</DropdownMenuItem> : null]]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Change a task's due date at its source (ClickUp, Linear or Jira), or clear it. `withDate` (a task's own page) shows the day
 * as a field with a chevron ("Due today"): amber on the day, red once late, dashed when there is none.
 */
export function DueMenu({ task, onChange, withDate = false, bare = false }) {
  const now = today();
  const options = [['Today', now], ['Tomorrow', addDays(now, 1)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];
  const overdue = taskDates(task).some((date) => date.kind === 'overdue');
  const dueToday = task.due_date === now && task.state !== 'done';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {withDate ? (
          <FieldButton bare={bare} label="Due" value={task.due_date ? `${dayWord(task.due_date)}${overdue ? ' · overdue' : ''}` : 'No due date'} empty={!task.due_date} tone={overdue ? 'danger' : dueToday ? 'warning' : undefined}
            aria-label={task.due_date ? `Due ${task.due_date}. Change the due date` : 'Set a due date'} title="Change or remove the due date" />
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="Change the due date" title={task.due_date ? `Due ${task.due_date}` : 'Set a due date'}>
            <CalendarClock className={task.due_date ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[[
          ...options.map(([label, day]) => <DropdownMenuItem key={label} onSelect={() => onChange(day)}>{label}</DropdownMenuItem>),
          <DropdownMenuItem key="pick" onSelect={(event) => { event.preventDefault(); }} className="p-0">
            <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
              Pick a day
              <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" defaultValue={task.due_date || ''} aria-label="Due date"
                onChange={(event) => event.target.value && onChange(event.target.value)} />
            </label>
          </DropdownMenuItem>
        ], [task.due_date ? <DropdownMenuItem key="clear" onSelect={() => onChange(null)}>Remove the due date</DropdownMenuItem> : null]]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Dec 10", or "Dec 10, 2025" when it was not this year. */
function shortDay(value) {
  const text = formatDate(value);
  return text.endsWith(`, ${today().slice(0, 4)}`) ? text.slice(0, -6) : text;
}

/**
 * The action and the state apart. Not done: an outlined green button that says what it does ("Mark done"), filling in on hover.
 * Done: a solid green badge that says where things stand ("Done · Dec 10"), not a button, beside a quiet Reopen. Pull requests
 * are finished at their source, so they only show the badge, and so does anything at Bitbucket, which pm only reads.
 */
export function DoneButton({ task, onChange }) {
  if (task.state !== 'done') {
    if (task.kind === 'pr' || !canChangeStatus(task)) return null;
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => onChange({ status: 'done' })} title="Mark this task done"
        className="border-success/60 text-success hover:bg-success hover:text-background">
        <Check aria-hidden="true" /> Mark done
      </Button>
    );
  }
  const notPlanned = shownState(task) === 'dropped';
  const Icon = notPlanned ? CircleX : CircleCheck;
  return (
    <>
      <span role="status" className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium ${notPlanned ? 'bg-muted text-muted-foreground' : 'bg-success text-background'}`}>
        <Icon className="size-4" aria-hidden="true" />{notPlanned ? 'Not planned' : 'Done'}{task.completed_at ? ` · ${shortDay(task.completed_at)}` : ''}
      </span>
      {task.kind === 'pr' || !canChangeStatus(task) ? null : <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ status: 'open' })}><RotateCcw aria-hidden="true" /> Reopen</Button>}
    </>
  );
}

/**
 * What an edit will most likely do to the task, shown at once while the API (and, for GitHub, ClickUp, Linear and Jira, the source)
 * answers, which can take seconds. The answer replaces it; a refusal takes it back. A change the source may refuse in other ways
 * (moving to another project) shows nothing early.
 */
function expected(body) {
  const fields = {};
  if (body.focus !== undefined) fields.focus = body.focus;
  if (body.title !== undefined) fields.title = body.title;
  if (body.planned_for !== undefined) fields.planned_for = body.planned_for;
  if (body.due_date !== undefined) fields.due_date = body.due_date;
  if (body.priority !== undefined) fields.priority = priorityName(body.priority);
  if (body.estimate_minutes !== undefined) fields.estimate_minutes = body.estimate_minutes;
  if (body.waiting_on !== undefined) fields.hold_note = body.waiting_on;
  if (body.follow_up_on !== undefined) fields.follow_up_on = body.follow_up_on;
  // Snoozing sets it aside until the day (pm only); waking clears it.
  if (body.snooze !== undefined) Object.assign(fields, { hold: body.snooze ? 'waiting' : null, snoozed: body.snooze !== null, follow_up_on: body.snooze, snoozed_until: body.snooze_at ?? null });
  // Waiting again after a reply: still waiting, and the reply is no longer new.
  if (body.wait_again) { fields.hold = 'waiting'; fields.new_reply = false; }
  const status = {
    open: { state: 'open', outcome: null, hold: null },
    in_progress: { state: 'active', hold: null },
    done: { state: 'done', hold: null },
    dropped: { state: 'done', outcome: 'not_planned', hold: null },
    waiting: { hold: 'waiting' },
    in_review: { hold: 'in_review' }
  }[body.status];
  return { ...status, ...fields };
}

/**
 * A task you can change: what it is now, and `change` to send an edit to the API (and say what it did, with Undo for a status).
 * `leaveOnDone` (a task's own page) goes to Today once the task is marked done, and its toast goes with you.
 */
export function useTaskChange(task, { leaveOnDone = false } = {}) {
  const router = useRouter();
  const [current, setCurrent] = useState(task);

  async function change(body, { undoable = true } = {}) {
    const before = { open: 'open', active: 'in_progress', done: 'done', dropped: 'dropped' }[shownState(current)];
    const early = expected(body);
    const undo = Object.fromEntries(Object.keys(early).map((field) => [field, current[field]]));
    setCurrent((previous) => ({ ...previous, ...early }));
    try {
      const updated = await apiFetch(`/tasks/${current.id}`, { method: 'PATCH', body });
      // A server that does not know a field leaves it alone and answers as if nothing was asked.
      if (body.project !== undefined && updated.project_id !== Number(body.project)) throw new Error('Not moved. The server may be out of date.');
      if (updated.deleted) toast.info('That task is no longer at its source');
      else setCurrent((previous) => ({ ...previous, ...updated }));
      // A change made in GitHub, ClickUp or Linear says what it did, and can be taken back.
      const leaving = leaveOnDone && body.status === 'done' && !updated.deleted;
      // Leaving the page always says what happened (pm's own tasks have no message from a source).
      const said = updated.message || (leaving ? `Marked ${current.title} done` : null);
      if (said) {
        toast.success(said, undoable && body.status && before !== body.status
          ? { action: { label: 'Undo', onClick: () => change({ status: before }, { undoable: false }) } }
          : undefined);
      }
      if (leaving) router.push('/');
      else { markActed([current.id]); router.refresh(); }
      return true;
    } catch (error) {
      setCurrent((previous) => ({ ...previous, ...undo }));
      toast.error('Could not update the task', { description: error.message });
      return false;
    }
  }

  // Deletes the task at its source (GitHub: closes it as not planned) after asking. On its own page it goes back to its client.
  async function remove({ leave = false } = {}) {
    if (!window.confirm(deleteWarning(current))) return false;
    try {
      const result = await apiFetch(`/tasks/${current.id}`, { method: 'DELETE' });
      toast.success(result.message);
      if (leave) router.push(current.client_slug ? `/clients/${current.client_slug}` : '/');
      else { markActed([current.id]); router.refresh(); }
      return true;
    } catch (error) {
      toast.error('Could not delete the task', { description: error.message });
      return false;
    }
  }

  // An agent started for the task moved it to in progress at its source.
  const started = () => { setCurrent((previous) => ({ ...previous, state: 'active' })); router.refresh(); };

  return { current, change, started, remove };
}

/** One row of a task's properties: its name, and its value (below the name where the list is two columns, beside it in the sidebar). */
function Property({ label, children }) {
  return (
    <div className="grid min-w-0 gap-0.5 lg:grid-cols-[5rem_minmax(0,1fr)] lg:items-center lg:gap-2">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm" style={{ overflowWrap: 'anywhere' }}>{children}</dd>
    </div>
  );
}

/** A folder's name (the last part of its path). */
const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

/**
 * A task's properties as labelled rows, the way Linear lists them beside an issue (a column at the right with room, two or three columns
 * after the text without): its status, priority, due day and plan, client and project, who it is for, how long it is expected to take,
 * when it changed, where it lives and which folders it is worked on in. A row with nothing to say is left out.
 */
function TaskProperties({ task, links, change, className = '' }) {
  const now = today();
  const shown = shownState(task);
  const state = stateLabels[shown] || task.state;
  const status = task.status && task.status.toLowerCase().replace(/[ _]/g, '') !== state.toLowerCase().replace(/[ _]/g, '') ? task.status : null;
  // A task in review says so in its status: the badge is left out rather than say it twice.
  const saysInReview = task.hold === 'in_review' && String(task.status || '').toLowerCase().replace(/[^a-z]/g, '') === 'inreview';
  const held = Boolean(task.hold) && task.state !== 'done' && !saysInReview;
  const estimate = estimateText(task);
  const assignees = assigneesText(task, { always: true });
  const href = sourceUrl(task, links);
  const history = task.start_date ? [`${task.start_date > now ? 'Starts' : 'Started'}`, formatDate(task.start_date)] : task.source_created_at ? ['Created', formatDate(task.source_created_at)] : null;
  return (
    <aside aria-label="Properties" className={className}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-2.5">
        <Property label="Status">
          <span className="inline-flex items-center gap-2"><StateButton task={task} onChange={change} /><span>{state}{status ? <span className="text-muted-foreground"> · {status}</span> : null}</span></span>
        </Property>
        {/* A closed task (done, or not planned) keeps its due day as text: there is nothing left to change. */}
        {canChangeDueDate(task) && task.state !== 'done'
          ? <Property label="Due"><DueMenu task={task} withDate bare onChange={(day) => change({ due_date: day })} /></Property>
          : task.due_date ? <Property label="Due"><span title={task.state === 'done' ? undefined : 'Set at its source'}>{dayWord(task.due_date)}</span></Property> : null}
        {task.client_slug ? <Property label="Client"><ClientPill slug={task.client_slug} name={task.client_name} task={task} /></Property> : null}
        {task.project_id ? <Property label="Project"><ProjectPill id={task.project_id} name={task.project_name} /></Property> : null}
        <Property label="Updated">{timeAgo(task.source_updated_at || task.updated_at)}</Property>
      </dl>
      {/* The rest, quieter: grey values after a hairline. */}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-2.5 [&_dd]:text-muted-foreground">
        {canChangePriority(task) && task.state !== 'done'
          ? <Property label="Priority"><PriorityMenu task={task} onChange={(priority) => change({ priority })} /></Property>
          : priorityLevel(task.priority) ? <Property label="Priority"><PriorityMark priority={task.priority} />{priorityLabel(task.priority)}</Property> : null}
        {task.state === 'done' ? null : <Property label="Planned"><PlanMenu task={task} withDate bare onPlan={(day) => change({ planned_for: day })} /></Property>}
        {assignedLabel(task) ? (
          <Property label="Assigned">
            <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info" title={`${assignedLabel(task)}${task.assigned_at ? `, ${timeAgo(task.assigned_at)}` : ''}`}>
              <UserRound className="size-3" aria-hidden="true" />{assignedLabel(task)}
            </Badge>
          </Property>
        ) : null}
        {assignees ? <Property label="Assignees"><span title={`Assigned to ${(task.assignees || []).join(', ')}`}>{assignees}</span></Property> : null}
        {task.state !== 'done' ? <Property label="Estimate"><EstimateField task={task} onChange={(minutes) => change({ estimate_minutes: minutes })} /></Property> : estimate ? <Property label="Estimate">{estimate}</Property> : null}
        {progressChip(task) ? <Property label="Progress">{progressChip(task).title}</Property> : null}
        {held ? <Property label={task.hold === 'in_review' ? 'In review' : task.snoozed ? 'Snoozed' : 'Waiting'}><HoldBadge task={task} /></Property> : null}
        {task.blocked_by?.length ? <Property label="Blocked by"><span className="text-warning" title={`Waiting on ${task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`}>{task.blocked_by.map((blocker) => blocker.id).join(', ')}</span></Property> : null}
        {/* A task made in pm can repeat, and any open task can start an agent when it is due; a source's own repeat is only said. */}
        {task.state === 'done' || task.kind === 'pr' || task.source !== 'pm' ? (task.recurring ? <Property label="Repeats">{task.recurring_label || 'On a schedule'}</Property> : null) : null}
        {task.state !== 'done' && task.kind !== 'pr' ? <ScheduleProperties task={task} Property={Property} /> : null}
        {task.state !== 'done' && task.show_on > now ? <Property label="Shows from">{dayWord(task.show_on)}</Property> : null}
        {task.parent_title ? <Property label="Part of">{task.parent_id ? <Link href={`/tasks/${task.parent_id}`} className="hover:underline">{task.parent_title}</Link> : task.parent_title}</Property> : null}
        {task.section ? <Property label="Section">{task.section}</Property> : null}
        {(task.labels || []).length ? <Property label="Labels">{task.labels.slice(0, 6).map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}</Property> : null}
        {history ? <Property label={history[0]}>{history[1]}</Property> : null}
        {task.author ? <Property label="Opened by">{task.author}</Property> : null}
        <Property label="Source">
          <span className="inline-flex min-w-0 items-center gap-1.5" title={`${sourceLabels[task.source] || task.source}${task.kind === 'pr' ? ' pull request' : ''}`}>
            <BrandIcon source={task.source} className="size-3.5 shrink-0" />
            {task.external_id ? (href ? <a href={href} {...linkTarget(href)} className="font-mono text-sm hover:underline">{task.external_id}</a> : <span className="font-mono text-sm">{task.external_id}</span>) : <span className="text-muted-foreground">{sourceLabels[task.source] || task.source}</span>}
          </span>
        </Property>
        {task.legacy_url ? <Property label="Moved from"><span className="inline-flex min-w-0 items-center gap-1.5"><BrandIcon source="linear" className="size-3.5 shrink-0" /><a href={task.legacy_url} {...linkTarget(task.legacy_url)} className="text-sm hover:underline">Linear</a></span></Property> : null}
        <div className="col-span-full grid min-w-0 gap-0.5 lg:grid-cols-[5rem_minmax(0,1fr)] lg:gap-2" data-testid="task-repos">
          <dt className="text-sm text-muted-foreground">Folders</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-sm">
            {task.project_repos?.length
              ? task.project_repos.map((repo) => <span key={repo} className="inline-flex items-center gap-1" title={repo}><Folder className="size-3" aria-hidden="true" />{repoName(repo)}<CopyButton text={repo} label={`Copy the path of ${repoName(repo)}`} iconOnly /></span>)
              : <span className="font-sans text-muted-foreground">Add a repository to the project to launch work.</span>}
          </dd>
        </div>
      </dl>
    </aside>
  );
}

/**
 * A task's own page: its title and what to do to it (Done, Focus, the tools in `children`, More) at the top of the text column, then `body`
 * (description, subtasks, pull requests, agents, notes, comments); its properties stand in a column beside them, and after them on a
 * narrow screen. Its pull requests are not here: they have a section of their own.
 */
function DetailHeader({ task, links, change, moreMenu, dialogs, body, children }) {
  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <header className="grid min-w-0 gap-3 lg:col-start-1">
        {/* A subtask says what it is part of above its title, and links to it when pm has it. */}
        {task.parent_title ? (
          <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
            <CornerDownRight className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="shrink-0">Subtask of</span>
            {task.parent_id
              ? <Link href={`/tasks/${task.parent_id}`} className="min-w-0 truncate text-foreground hover:underline">{task.parent_title}</Link>
              : <span className="min-w-0 truncate">{task.parent_title}</span>}
          </p>
        ) : null}
        <h1 className="min-w-0 text-xl font-semibold leading-tight sm:text-2xl" style={{ overflowWrap: 'anywhere' }}>{task.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <DoneButton task={task} onChange={change} />
          {task.state === 'done' ? null : (
            <Button type="button" variant="outline" size="sm" aria-pressed={Boolean(task.focus)} onClick={() => change({ focus: !task.focus })}
              title={task.focus ? 'Remove from focus' : 'Add to focus'} className={task.focus ? 'border-amber-500/50 bg-amber-500/10 text-amber-600' : 'text-muted-foreground'}>
              <Target aria-hidden="true" /> {task.focus ? 'Focused' : 'Focus'}
            </Button>
          )}
          {children}
          <ReplyOutcomes task={task} change={change} />
          <SnoozeMenu task={task} onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} />
          <div className="ml-auto flex items-center gap-1">{moreMenu}</div>
        </div>
      </header>
      <TaskProperties task={task} links={links} change={change} className="order-last border-t border-border pt-4 lg:order-none lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:border-l lg:border-t-0 lg:pt-0 lg:pl-6" />
      <div className="grid min-w-0 content-start gap-7 lg:col-start-1">{body}</div>
      {dialogs}
    </div>
  );
}

/**
 * `depth` indents a subtask under its parent; a subtask shown on its own says what it is part of instead. `detail` is the task's own page: it lays out the title, `children` (more buttons) with Done and Focus, its properties and `body` (the sections under them).
 * `compact` (a half-width column) drops the Start Agent button, which stays in the More menu. `selecting` (a list in select mode) leaves out the row's own buttons: the bar of the selection takes over.
 * `leaving` (a task that the list just dropped, kept for a moment) folds the row away. `lead` is a control placed before the status circle (End of Day's carry-over checkbox, a list's select mode) and `note` a line of meta added after the chips (why the task is listed).
 * `highlight` marks what needs attention (late in red, important in amber: Focus, Urgent or High priority), and Today's list also leaves out the day a task is planned for, and any time (the list is already by day, and where a task sits says it).
 */
/** The priority a list row says with a tint (urgent in red, high in amber), or null: the others, and a finished task, are left plain so the list stays calm. */
const rowPriority = (task) => (task.state === 'done' ? null : { 4: 'urgent', 3: 'high' }[priorityLevel(task.priority)] || null);

export function TaskRow({ task, links, showClient = true, showProject = true, depth = 0, detail = false, highlight = false, compact = false, selecting = false, leaving = false, lead = null, note = null, body = null, children }) {
  const { current, change, started, remove } = useTaskChange(task, { leaveOnDone: detail });
  const fold = useFold(leaving);
  const urgency = highlight ? urgencyOf(current, today()) : null;
  const reason = urgency === 'important' ? importance(current) : null;
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [renaming, setRenaming] = useState(false); const [detailing, setDetailing] = useState(false);
  const [parenting, setParenting] = useState(false); const [subtasking, setSubtasking] = useState(false);
  const [waiting, setWaiting] = useState(false); const [noting, setNoting] = useState(false);
  const canLaunch = Boolean(current.project_repos?.length);
  const repos = current.project_repos;
  const hasThread = Boolean(current.thread_status);
  // A task's own page shows everything; a list shows what the person chose (Settings → Appearance → Tasks → Preview).
  const chosen = useTaskPreview();
  const show = (item) => detail || chosen[item];
  const dates = show('dates') ? taskDates(current) : [];
  // A closed task (done, or not planned) has no work to start: the agent buttons and menu items are left out.
  const closed = current.state === 'done';

  const moreMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[
          // With an agent already on the task, the first opens its thread and the second starts another; without one they are the same.
          [
            closed ? null : <DropdownMenuItem key="agent" disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, repos, hasThread, onStarted: started })}><Rocket /> {hasThread ? 'Open the agent' : 'Start an agent'}</DropdownMenuItem>,
            hasThread && !closed ? <DropdownMenuItem key="new-agent" disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, newThread: true, repos, onStarted: started })}><Rocket /> Start a new agent</DropdownMenuItem> : null,
            canResearch(current) ? <DropdownMenuItem key="research" onSelect={() => research({ taskId: current.id, onStarted: started })}><Search /> Research with AI</DropdownMenuItem> : null,
            closed ? null : <DropdownMenuItem key="prompt" disabled={!canLaunch} onSelect={() => setEditing(true)}><Rocket /> Edit the prompt, then start…</DropdownMenuItem>,
            <DropdownMenuItem key="terminal" disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 'terminal', repos })}><SquareTerminal /> Open in terminal</DropdownMenuItem>,
            <DropdownMenuItem key="editor" disabled={!canLaunch} onSelect={() => launch({ taskId: current.id, action: 'editor', repos })}><Code /> Open repository in editor</DropdownMenuItem>,
            <DropdownMenuItem key="copy-prompt" onSelect={() => copyPrompt(current.id)}><Clipboard /> Copy as prompt</DropdownMenuItem>,
            <DropdownMenuItem key="copy-url" onSelect={() => copyTaskUrl(current.id)}><Link2 /> Copy URL</DropdownMenuItem>,
            current.branch ? <DropdownMenuItem key="copy-branch" onSelect={() => copyBranch(current.branch)}><GitBranch /> Copy branch name</DropdownMenuItem> : null,
          ],
          // Status: with someone else, or being checked.
          current.kind !== 'pr' && canChangeStatus(current) && current.state !== 'done' ? [
            <DropdownMenuItem key="waiting" onSelect={() => setWaiting(true)}><Hourglass /> {current.hold === 'waiting' ? 'Waiting on…' : 'Mark as waiting…'}</DropdownMenuItem>,
            current.hold === 'in_review' ? null : <DropdownMenuItem key="in-review" onSelect={() => change({ status: 'in_review' })}><Eye /> Mark as in review</DropdownMenuItem>,
            current.hold ? <DropdownMenuItem key="back" onSelect={() => change({ status: 'in_progress' })}><Play /> Back to work</DropdownMenuItem> : null,
          ] : [],
          [
            canEditTitle(current) ? <DropdownMenuItem key="rename" onSelect={() => setRenaming(true)}><Pencil /> Edit title…</DropdownMenuItem> : null,
            canChangePriority(current) && !closed ? (
              <DropdownMenuSub key="priority">
                <DropdownMenuSubTrigger><SignalHigh /> Priority</DropdownMenuSubTrigger>
                <DropdownMenuSubContent><PriorityItems task={current} onChange={(priority) => change({ priority })} /></DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null,
            canEditDetails(current) ? <DropdownMenuItem key="details" onSelect={() => setDetailing(true)}><Tags /> Labels, assignees and blockers…</DropdownMenuItem> : null,
            canMoveProject(current) ? <DropdownMenuItem key="move" onSelect={() => setMoving(true)}><FolderInput /> Move to another project…</DropdownMenuItem> : null,
            canHaveSubtasks(current) ? <DropdownMenuItem key="subtask" onSelect={() => setSubtasking(true)}><ListPlus /> Add subtask…</DropdownMenuItem> : null,
            canHaveSubtasks(current) ? <DropdownMenuItem key="parent" onSelect={() => setParenting(true)}><CornerDownRight /> Make a subtask of…</DropdownMenuItem> : null,
          ],
          // A note about the task is rare, so it has no button of its own: the task's Notes section appears once it has one.
          [current.kind !== 'pr' ? <DropdownMenuItem key="wrap-up" asChild><Link href={`/workflows/wrap-up?task=${current.id}`}><PackageCheck /> Wrap up…</Link></DropdownMenuItem> : null, <DropdownMenuItem key="note" onSelect={() => setNoting(true)}><NotebookPen /> New note…</DropdownMenuItem>],
          [current.url ? <DropdownMenuItem key="source" asChild><a href={sourceUrl(current, links)} {...linkTarget(sourceUrl(current, links))}><BrandIcon source={current.source} /> Open in {sourceLabels[current.source]}</a></DropdownMenuItem> : null],
          [canDeleteTask(current) ? <DropdownMenuItem key="delete" variant="destructive" onSelect={() => remove({ leave: detail })}><Trash2 /> {current.source === 'github' ? 'Close as not planned…' : 'Delete task…'}</DropdownMenuItem> : null],
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const dialogs = (
    <>
      <LaunchDialog taskId={current.id} open={editing} onOpenChange={setEditing} />
      {waiting ? <WaitingDialog task={current} open={waiting} onOpenChange={setWaiting} onSave={(fields) => change({ status: 'waiting', ...fields })} /> : null}
      {subtasking ? <NewTaskDialog parent={current} open={subtasking} onOpenChange={setSubtasking} /> : null}
      {parenting ? <ParentDialog task={current} open={parenting} onOpenChange={setParenting} onChoose={(parent) => change({ parent_id: parent })} /> : null}
      {noting ? <NewNoteDialog task={current.id} open={noting} onOpenChange={setNoting} /> : null}
      {detailing ? <TaskDetailsDialog task={current} open={detailing} onOpenChange={setDetailing} onSave={(fields) => change(fields, { undoable: false })} /> : null}
      {renaming ? <EditTitleDialog task={current} open={renaming} onOpenChange={setRenaming} onSave={(title) => change({ title })} /> : null}
      {moving ? <MoveDialog task={current} open={moving} onOpenChange={setMoving} onMove={(project) => change({ project })} /> : null}
    </>
  );

  if (detail) return <DetailHeader task={current} links={links} change={change} moreMenu={moreMenu} dialogs={dialogs} body={body}>{children}</DetailHeader>;

  return (
    <li ref={fold} className="task-row" data-urgency={urgency || undefined} data-priority={rowPriority(current) || undefined} data-snoozed={asleep(current) || undefined} data-leaving={leaving || undefined} aria-hidden={leaving || undefined} style={depth ? { paddingLeft: `${1.25 + depth * 1.75}rem` } : undefined}>
      <div className="flex min-w-0 flex-1 items-start gap-3 md:items-center">
        {lead ? <div className="pt-1 md:pt-0">{lead}</div> : null}
        <div className="pt-0.5 md:pt-0"><StateButton task={current} onChange={change} /></div>
        <div className="min-w-0 md:flex md:flex-1 md:flex-wrap md:items-center md:justify-between md:gap-x-4 md:gap-y-1">
          <div className="flex items-start gap-1.5 md:min-w-48 md:max-w-full md:flex-auto">
            <Link href={`/tasks/${current.id}`} className={`task-title hover:underline ${current.state === 'done' ? 'text-muted-foreground line-through' : ''}`}>
              {current.title}
            </Link>
            {rowPriority(current) ? <span className="sr-only">, {priorityLabel(current.priority)}</span> : null}
          </div>
          <div className="task-meta">
            {urgency === 'overdue' && !dates.some((date) => date.kind === 'overdue') ? <Badge variant="danger" className="px-1.5 py-0 text-[11px]">Overdue</Badge> : null}
            {reason ? <Badge variant="warning" className="gap-1 px-1.5 py-0 text-[11px]">{current.focus ? <Target aria-hidden="true" /> : <Flag aria-hidden="true" />}{reason}</Badge> : null}
            {showClient && show('client') && current.client_slug ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
            {showProject && show('project') && current.project_id ? <ProjectPill id={current.project_id} name={current.project_name} /> : null}
            {show('assigned') && assignedLabel(current) ? (
              <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info" title={`${assignedLabel(current)}${current.assigned_at ? `, ${timeAgo(current.assigned_at)}` : ''}`}>
                <UserRound className="size-3" aria-hidden="true" />{assignedLabel(current)}
              </Badge>
            ) : null}
            <HoldBadge task={current} />
            {detail || !show('source') ? null : <SourceBadge task={current} plain={!show('source_logo')} />}
            {!depth && current.parent_title ? (
              current.parent_id
                ? <Link href={`/tasks/${current.parent_id}`} className="hover:text-foreground">Part of {current.parent_title}</Link>
                : <span>Part of {current.parent_title}</span>
            ) : null}
            {current.recurring ? <span title={current.recurring_label ? `Repeats: ${current.recurring_label}` : 'Repeats on a schedule'} className="inline-flex items-center gap-1"><Repeat className="size-3" aria-hidden="true" />Recurring</span> : null}
            {current.blocked_by?.length ? <span title={`Waiting on ${current.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`} className="inline-flex items-center gap-1 text-warning"><Ban className="size-3" aria-hidden="true" />Blocked by {current.blocked_by.map((blocker) => blocker.id).join(', ')}</span> : null}
            <Progress task={current} detail={detail} agent={show('agent')} pullRequest={show('pull_request')} />
            {current.subtask_count ? <span>{current.subtask_count} open {current.subtask_count === 1 ? 'subtask' : 'subtasks'}</span> : null}
            {current.section ? <span>{current.section}</span> : null}
            <TaskFacts task={current} />
            {dates.filter((date) => !(highlight && (date.kind === 'planned' || date.kind === 'missed'))).map((date) => <span key={date.kind} className={date.kind === 'overdue' || date.kind === 'missed' ? 'font-medium text-danger' : date.kind === 'planned' ? 'text-foreground' : undefined}>{date.text}</span>)}
            {(current.labels || []).slice(0, 4).map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}
            {note}
          </div>
          {current.new_reply ? <div className="mt-2 md:basis-full"><ReplyOutcomes task={current} change={change} /></div> : null}
        </div>
      </div>
      {selecting ? null : <div className={`task-actions${detail ? ' flex-wrap' : ' hover-actions'}`}>
        {detail ? <DoneButton task={current} onChange={change} /> : null}
        {closed ? null : (
          <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => change({ focus: !current.focus })}
            aria-label={current.focus ? 'Remove from focus' : 'Add to focus'} title={current.focus ? 'Remove from focus' : 'Add to focus'}>
            <Target className={current.focus ? 'text-amber-500' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
        <PlanMenu task={current} onPlan={(day) => change({ planned_for: day })} />
        <SnoozeMenu task={current} onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} />
        {canChangeDueDate(current) ? <DueMenu task={current} withDate={detail} onChange={(day) => change({ due_date: day })} /> : null}
        {compact || closed ? null : (
          // With an agent already on the task this starts another (the one working on it is opened from the More menu).
          <Button type="button" variant="outline" size="sm" disabled={!canLaunch} onClick={() => launch({ taskId: current.id, repos, newThread: hasThread, onStarted: started })}
            title={canLaunch ? (hasThread ? 'Start another agent for this task, in a new worktree' : 'Start an agent for this task in a new worktree') : 'Set the project\'s repository folder to launch work'}>
            <Rocket aria-hidden="true" /> {hasThread ? 'Start a New Agent' : 'Start Agent'}
          </Button>
        )}
        {moreMenu}
      </div>}
      {dialogs}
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

export default function TaskList({ tasks, links, showClient, showProject, highlight = false, empty = 'Nothing here.', selectable = true }) {
  const { selecting, lead, startButton, bar, shared, barAtPage } = useListSelection(tasks ?? []);
  const shown = useLeaving(tasks ?? []);
  if (!shown.length) return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const leavingIds = new Set(shown.filter((row) => row.leaving).map((row) => row.item.id));
  return (
    <div className="grid gap-2">
      {selectable && !shared ? startButton : null}
      <ul className="task-list">
        {nestTasks(shown.map((row) => row.item)).map(({ task, depth }) => (
          <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} showClient={showClient} showProject={showProject} depth={depth} highlight={highlight} selecting={selecting} lead={lead(task)} leaving={leavingIds.has(task.id)} />
        ))}
      </ul>
      {barAtPage ? null : bar}
    </div>
  );
}
