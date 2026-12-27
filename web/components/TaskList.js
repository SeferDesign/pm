'use client';

import { useRowKeys } from '../lib/row-keys.js';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarPlus, Check, Circle, CircleCheck, CircleDot, CircleX, Clipboard, Code, FolderInput, Link2, MessageSquare, MoreHorizontal, Ban, ChevronDown, Repeat2, Rocket, RotateCcw, GitPullRequest, Target, SquareTerminal, Sun, Trash2, UserRound, Eye, GitBranch, Hourglass, Play, ListPlus, CornerDownRight, Clock, MessageSquareReply, Users, Folder, NotebookPen, Moon, ListChecks, Pencil, Search, SignalHigh, PackageCheck, Tags } from 'lucide-react';
import NeedsDetail from './NeedsDetail.js';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { taskWorkLeft } from '../lib/agent-runs.js';
import { appLink, assignedLabel, clientColor, canChangeDueDate, canChangePriority, canChangeStatus, canDeleteTask, canEditDetails, canEditTitle, canHaveSubtasks, canMoveProject, asleep, dayWord, deleteWarning, formatDate, heldFor, linkTarget, shortDay, shownState, sourceLabels, sourceUrl, stateLabels, taskDates, timeAgo, today } from '../lib/format.js';
import { canResearch, copyBranch, copyPrompt, copyTaskUrl, launch, research } from '../lib/launch.js';
import { standing } from '../lib/pullrequest.js';
import { assigneesText, commentChip, estimateText, priorityLabel, priorityLevel, priorityName, progressChip } from '../lib/task-facts.js';
import { EstimateField } from './EstimateField.js';
import { ScheduleProperties } from './ScheduleFields.js';
import PullRequestLink from './PullRequestLink.js';
import { GotIt } from './AssignedToYou.js';
import { useListSelection } from './BulkBar.js';
import { DueItems, DueMenu, PhoneMenuSection, PlanItems, PlanMenu } from './DayMenus.js';
import { markActed, useFold, useLeaving } from './useLeaving.js';
import { cameFromApp } from '../lib/history.js';
import { dragProps } from '../lib/drag.js';
import { snoozeBack, statusBack } from '../lib/task-undo.js';
import { PriorityItems, PriorityMark, PriorityMenu } from './PriorityMenu.js';
import { useTaskPreview } from './TaskPreview.js';
import BrandIcon from './BrandIcon.js';
import CopyButton from './CopyButton.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import LaunchDialog from './LaunchDialog.js';
import MoveDialog from './MoveDialog.js';
import { useStartNote } from './NewNoteButton.js';
import NewTaskDialog from './NewTaskDialog.js';
import ParentDialog from './ParentDialog.js';
import ReplyOutcomes from './ReplyOutcomes.js';
import SnoozeMenu, { snoozedUntilBrief, SnoozeItems, SnoozePicker } from './SnoozeMenu.js';
import StartAgentButtons from './StartAgentButtons.js';
import WaitingDialog from './WaitingDialog.js';
import WaitingBanner from './WaitingBanner.js';
import EditTitleDialog from './EditTitleDialog.js';
import TaskDetailsDialog from './TaskDetailsDialog.js';
import { agentMarkOf } from './agentMark.js';
import { ProjectMenuValue, SourceLink } from './TaskPropertyValues.js';
import WorkLeftBadge from './WorkLeftBadge.js';
import { useShowMore } from './ShowMore.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger, Badge, Button } from '@seferdesign/ui';

/** Where a task comes from. With `iconOnly` (a list row) its logo says it, and the name is the tooltip. */
export function SourceBadge({ task, plain, iconOnly = false }) {
  const name = sourceLabels[task.source] || task.source;
  const words = `${name}${task.kind === 'pr' ? ' pull request' : ''}`;
  return (
    <span className="inline-flex items-center gap-1" title={iconOnly ? words : undefined}>
      <BrandIcon source={task.source} plain={plain} className="size-3" />
      {iconOnly ? <><span className="sr-only">{words}</span>{task.kind === 'pr' ? <span aria-hidden="true">Pull request</span> : null}</> : words}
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
 * The task's status circle. A press opens the statuses the task can take (GitHub, ClickUp, Linear and Jira change at the source; starting also
 * assigns it to you). Pull requests only show their state. `label` puts words beside the circle, as a task's properties do.
 */
function StateButton({ task, onChange, label = null }) {
  const shown = shownState(task);
  const held = task.state !== 'done' ? task.hold : null;
  const snoozed = held === 'waiting' && Boolean(task.snoozed);
  const Icon = (snoozed ? Moon : held === 'waiting' ? Hourglass : held === 'in_review' ? Eye : { done: CircleCheck, dropped: CircleX, active: CircleDot }[shown]) || Circle;
  const color = snoozed ? 'text-info' : held === 'waiting' ? 'text-warning' : shown === 'done' ? 'text-success' : held ? 'text-info' : shown === 'active' ? 'text-warning' : 'text-muted-foreground';
  const [waiting, setWaiting] = useState(false);
  const name = snoozed ? 'Snoozed' : held === 'waiting' ? 'Waiting' : held === 'in_review' ? 'In review' : stateLabels[shown] || shown;
  if (task.kind === 'pr' || !canChangeStatus(task)) {
    return <span className="inline-flex items-center gap-2"><Icon className={`size-4 shrink-0 ${color}`} aria-label={name} />{label}</span>;
  }
  const done = task.state === 'done';
  const items = done
    ? [<DropdownMenuItem key="open" onSelect={() => onChange({ status: 'open' })}><RotateCcw /> Reopen</DropdownMenuItem>]
    : [
      snoozed ? <DropdownMenuItem key="wake" onSelect={() => onChange({ snooze: null })}><Sun /> Wake now</DropdownMenuItem> : null,
      shown !== 'active' || held ? <DropdownMenuItem key="start" onSelect={() => onChange({ status: 'in_progress' })}><Play /> {held ? 'Back to work' : 'Start'}</DropdownMenuItem> : null,
      <DropdownMenuItem key="done" onSelect={() => onChange({ status: 'done' })}><Check /> Mark done</DropdownMenuItem>,
      held !== 'in_review' ? <DropdownMenuItem key="review" onSelect={() => onChange({ status: 'in_review' })}><Eye /> In review</DropdownMenuItem> : null,
      <DropdownMenuItem key="waiting" onSelect={() => setWaiting(true)}><Hourglass /> Waiting…</DropdownMenuItem>
    ];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="inline-flex shrink-0 items-center gap-2 rounded-full" aria-label={`Status: ${name}. Change it`} title={`Status: ${name}`}>
            <Icon className={`size-4 ${color}`} aria-hidden="true" />{label}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start"><DropdownMenuGroups groups={[items]} /></DropdownMenuContent>
      </DropdownMenu>
      {waiting ? <WaitingDialog task={task} open={waiting} onOpenChange={setWaiting} onSave={(fields) => onChange({ status: 'waiting', ...fields })} /> : null}
    </>
  );
}

/** "Waiting on Dana", "In review": the mark on a held task, with the follow-up day (red once it has come). How long is its tooltip. */
export function HoldBadge({ task, hideSnoozeEnded = false }) {
  if (!task.hold || task.state === 'done') return null;
  if (task.hold === 'in_review') {
    return <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info" title={heldFor(task) ? `In review for ${heldFor(task)}` : undefined}><Eye className="size-3" aria-hidden="true" />In review</Badge>;
  }
  const due = task.snoozed_until ? Date.parse(task.snoozed_until) <= Date.now() : task.follow_up_on && task.follow_up_on <= today();
  if (task.snoozed) {
    // Under "Snooze ended" the heading says it.
    if (due && hideSnoozeEnded) return null;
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
      <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-warning" title={heldFor(task) ? `Waiting for ${heldFor(task)}` : undefined}><Hourglass className="size-3" aria-hidden="true" />{text}</Badge>
      {task.follow_up_on ? <span className={due ? 'font-medium text-danger' : undefined}>{due ? 'Follow up now' : `Follow up ${shortDay(task.follow_up_on)}`}</span> : null}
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
  // A list marks a pull request only when it needs you; the task's own page always names it.
  const hasPr = pullRequest && (task.pr_count || task.pr_status) && (detail || problems.length);
  const prText = [task.pr_count > 1 ? `${task.pr_count} pull requests` : 'Pull request open', ...all.map((item) => item.text)].join(', ');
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
        <Icon className="size-4" aria-hidden="true" />{notPlanned ? 'Not planned' : 'Done'}{task.completed_at ? ` ${shortDay(task.completed_at)}` : ''}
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
 * A task you can change: what it is now, and `change` to send an edit to the API (and say what it did, with Undo for a status or a snooze).
 * `leaveOnDone` (a task's own page) goes back once the task is marked done, and its toast goes with you.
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
      // Done, dropped and snoozed say what happened and can be taken back, with or without a message from a source.
      // A mark (waiting, in review, snoozed) is put back with the status, even when the status itself reads the same.
      const undoStatus = body.status && (before !== body.status || current.hold) ? statusBack(current) : null;
      const back = undoable ? undoStatus || (body.snooze ? snoozeBack(current) : null) : null;
      const said = updated.message || (['done', 'dropped'].includes(body.status) ? `Marked ${current.title} ${body.status === 'done' ? 'done' : 'not planned'}` : body.snooze ? 'Snoozed' : null);
      const undoIt = async () => { for (const step of back) if (!await change(step, { undoable: false })) break; };
      if (said) toast.success(said, back ? { action: { label: 'Undo', onClick: undoIt } } : undefined);
      // A task's own page goes back to where you came from (a list, a project), not to Today; reached directly, it stays.
      markActed([current.id]);
      if (leaving && cameFromApp()) { router.back(); setTimeout(() => router.refresh(), 300); } else router.refresh();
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
      // GitHub only closes an issue, so it can be opened again.
      toast.success(result.message, result.dropped ? { action: { label: 'Undo', onClick: () => change({ status: 'open' }, { undoable: false }) } } : undefined);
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
 * when it changed, where it lives and which folders it is worked on in. A row with nothing to say is left out. Behind "More": an unset
 * priority, estimate or repeat, an assignee who is only you, the source, where it moved from and the folders.
 */
function TaskProperties({ task, links, change, className = '' }) {
  const now = today();
  const [showsMore, setShowsMore] = useState(false);
  const shown = shownState(task);
  const state = stateLabels[shown] || task.state;
  const status = task.status && task.status.toLowerCase().replace(/[ _]/g, '') !== state.toLowerCase().replace(/[ _]/g, '') ? task.status : null;
  // A task in review says so in its status: the badge is left out rather than say it twice.
  const saysInReview = task.hold === 'in_review' && String(task.status || '').toLowerCase().replace(/[^a-z]/g, '') === 'inreview';
  // A waiting task says so in the banner under its title (`WaitingBanner`), not here.
  const held = Boolean(task.hold) && task.state !== 'done' && !saysInReview && (task.hold !== 'waiting' || task.snoozed);
  const estimate = estimateText(task);
  // One person who both has it and opened it is named once, as who has it. Only you (the one assignee, on a project that reads only
  // your work) is behind "More", with the folders and where it moved from.
  const names = (task.assignees || []).filter(Boolean);
  const same = names.length === 1 && task.author && names[0].toLowerCase() === task.author.toLowerCase();
  const opener = same ? null : task.author;
  const onlyMine = names.length === 1 && task.project_assigned_only !== false;
  const assignees = assigneesText(task, { always: true });
  const assigneeRow = assignees ? <Property label="Assignee"><span title={`Assigned to ${names.join(', ')}`}>{assignees}</span></Property> : null;
  const href = sourceUrl(task, links);
  // Set, these sit in the list; unset, behind "More".
  const open = task.state !== 'done';
  const priorityUnset = open && canChangePriority(task) && !priorityLevel(task.priority);
  const estimateUnset = open && !estimate;
  const repeatUnset = open && task.kind !== 'pr' && task.source === 'pm' && !task.schedule?.repeat;
  const priorityRow = <Property label="Priority"><PriorityMenu task={task} onChange={(priority) => change({ priority })} /></Property>;
  const estimateRow = <Property label="Estimate"><EstimateField bare task={task} onChange={(minutes) => change({ estimate_minutes: minutes })} /></Property>;
  const history = task.start_date ? [`${task.start_date > now ? 'Starts' : 'Started'}`, formatDate(task.start_date)] : task.source_created_at ? ['Created', formatDate(task.source_created_at)] : null;
  return (
    <aside aria-label="Properties" className={className}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-2.5">
        <Property label="Status">
          <StateButton task={task} onChange={change} label={<span title={status ? state : undefined}>{status || state}</span>} />
        </Property>
        {/* A closed task (done, or not planned) keeps its due day as text: there is nothing left to change. */}
        {canChangeDueDate(task) && task.state !== 'done'
          ? <Property label="Due"><DueMenu task={task} withDate bare onChange={(day) => change({ due_date: day })} /></Property>
          : task.due_date ? <Property label="Due"><span title={task.state === 'done' ? undefined : 'Set at its source'}>{dayWord(task.due_date)}</span></Property> : null}
        {task.client_slug ? <Property label="Client"><ClientPill slug={task.client_slug} name={task.client_name} task={task} /></Property> : null}
        {task.project_id ? <Property label="Project">{canMoveProject(task) ? <ProjectMenuValue task={task} change={change} /> : <ProjectPill id={task.project_id} name={task.project_name} />}</Property> : null}
      </dl>
      {/* The rest, quieter: grey values after a hairline. */}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-border pt-4 sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-2.5 [&_dd]:text-muted-foreground">
        {canChangePriority(task) && task.state !== 'done'
          ? (priorityUnset ? null : priorityRow)
          : priorityLevel(task.priority) ? <Property label="Priority"><PriorityMark priority={task.priority} />{priorityLabel(task.priority)}</Property> : null}
        {task.state === 'done' ? null : <Property label="Planned"><PlanMenu task={task} withDate bare onPlan={(day) => change({ planned_for: day })} /></Property>}
        {onlyMine ? null : assigneeRow}
        {open ? (estimateUnset ? null : estimateRow) : estimate ? <Property label="Estimate">{estimate}</Property> : null}
        {progressChip(task) ? <Property label="Progress">{progressChip(task).title}</Property> : null}
        {held ? <Property label={task.hold === 'in_review' ? 'In review' : 'Snoozed'}><HoldBadge task={task} /></Property> : null}
        {task.blocked_by?.length ? <Property label="Blocked by"><span className="text-warning" title={`Waiting on ${task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`}>{task.blocked_by.map((blocker) => blocker.id).join(', ')}</span></Property> : null}
        {/* A task made in pm can repeat, and any open task can start an agent when it is due; a source's own repeat is only said. */}
        {task.state === 'done' || task.kind === 'pr' || task.source !== 'pm' ? (task.recurring ? <Property label="Repeats">{task.recurring_label || 'On a schedule'}</Property> : null) : null}
        {open && task.kind !== 'pr' && !repeatUnset ? <ScheduleProperties task={task} Property={Property} /> : null}
        {task.state !== 'done' && task.show_on > now ? <Property label="Shows from">{dayWord(task.show_on)}</Property> : null}
        {task.parent_title ? <Property label="Part of">{task.parent_id ? <Link href={`/tasks/${task.parent_id}`} className="hover:underline">{task.parent_title}</Link> : task.parent_title}</Property> : null}
        {task.section ? <Property label="Section">{task.section}</Property> : null}
        {(task.labels || []).length ? <Property label="Labels">{task.labels.slice(0, 6).map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}</Property> : null}
        {history ? <Property label={history[0]}>{history[1]}</Property> : null}
        {opener ? <Property label="Opened by">{opener}</Property> : null}
        {showsMore ? (
          <>
            {priorityUnset ? priorityRow : null}
            {estimateUnset ? estimateRow : null}
            {repeatUnset ? <ScheduleProperties task={task} Property={Property} /> : null}
            {onlyMine ? assigneeRow : null}
            <Property label="Source">
              <span className="inline-flex min-w-0 items-center gap-1.5" title={`${sourceLabels[task.source] || task.source}${task.kind === 'pr' ? ' pull request' : ''}`}>
                <SourceLink task={task} href={href} />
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
          </>
        ) : null}
      </dl>
      <button type="button" aria-expanded={showsMore} onClick={() => setShowsMore((open) => !open)}
        className="mt-3 inline-flex cursor-pointer items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground">
        {showsMore ? 'Less' : 'More'}<ChevronDown className={`size-3 ${showsMore ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
    </aside>
  );
}

/** A task's own page: its title, then `body`; wide, a column beside them has the actions and properties. Narrow, the actions are under the title and the properties last. */
function DetailHeader({ task, links, change, moreMenu, dialogs, body, children }) {
  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,41rem)_17rem] lg:grid-rows-[auto_1fr] lg:justify-center xl:gap-x-16">
      <header className="order-1 grid min-w-0 gap-3 lg:col-start-1 lg:row-start-1">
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
        <h1 className="min-w-0 text-xl font-semibold leading-tight sm:text-2xl lg:text-[1.75rem] lg:tracking-tight" style={{ overflowWrap: 'anywhere' }}>{task.title}</h1>
        {task.hold === 'waiting' && !task.snoozed && task.state !== 'done' ? <WaitingBanner task={task} change={change} /> : null}
      </header>
      {/* Wide, a column at the right: what to do (start an agent, mark done, the tools) and then the properties. Narrow, the actions stay under the title and the properties go last. */}
      <div className="contents lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:grid lg:content-start lg:gap-6">
        <div className="order-2 -mt-2 flex flex-wrap items-center gap-2 lg:mt-0">
          <StartAgentButtons task={task} variant="secondary" className="hidden w-full lg:flex [&>button]:h-10 [&>button:first-child]:flex-1" />
          <div className="contents lg:flex lg:w-full lg:flex-wrap lg:items-center lg:gap-2 lg:empty:hidden lg:[&>button:only-child]:h-10 lg:[&>button:only-child]:w-full"><DoneButton task={task} onChange={change} /></div>
          {task.state === 'done' ? null : (
            <Button type="button" variant="outline" size="sm" aria-pressed={Boolean(task.focus)} onClick={() => change({ focus: !task.focus })}
              title={task.focus ? 'Remove from focus' : 'Add to focus'} className={task.focus ? 'border-warning/50 bg-warning/10 text-warning' : 'text-muted-foreground lg:border-transparent lg:shadow-none'}>
              <Target aria-hidden="true" /> <span className="lg:sr-only">{task.focus ? 'Focused' : 'Focus'}</span>
            </Button>
          )}
          {children}
          <ReplyOutcomes task={task} change={change} />
          <SnoozeMenu task={task} onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} />
          <div className="ml-auto flex items-center gap-1">{moreMenu}</div>
        </div>
        <TaskProperties task={task} links={links} change={change} className="order-4 border-t border-divider pt-4 lg:border-t-0 lg:pt-0 [&_[data-slot=badge]]:border-0! [&_[data-slot=badge]]:bg-transparent! [&_[data-slot=badge]]:p-0! [&_[data-slot=badge]]:text-sm! [&_[data-slot=badge]]:font-normal!" />
      </div>
      <div className="order-3 grid min-w-0 content-start gap-7 lg:col-start-1 lg:row-start-2">{body}</div>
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
/** The priority a list row marks with an icon, or null: only urgent and high, and never a finished task, so the list stays calm. */
const rowPriority = (task) => (task.state === 'done' ? null : { 4: 'urgent', 3: 'high' }[priorityLevel(task.priority)] || null);

export function TaskRow({ task, links, showClient = true, showProject = true, depth = 0, detail = false, highlight = false, compact = false, selecting = false, leaving = false, lead = null, assigned = false, bareAssigner = false, acknowledge = false, day = null, hideSnoozeEnded = false, note = null, body = null, needs = null, onPick = null, children }) {
  const { current, change, started, remove } = useTaskChange(task, { leaveOnDone: detail });
  const fold = useFold(leaving);
  const byPointer = useRef(false);
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const [renaming, setRenaming] = useState(false); const [detailing, setDetailing] = useState(false);
  const [parenting, setParenting] = useState(false); const [subtasking, setSubtasking] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [startNote] = useStartNote({ task: task.id });
  const [snoozing, setSnoozing] = useState(false);
  const canLaunch = Boolean(current.project_repos?.length);
  const repos = current.project_repos;
  const hasThread = Boolean(current.thread_status);
  // A task's own page shows everything; a list shows what the person chose (Settings → Appearance → Tasks → Preview).
  const chosen = useTaskPreview();
  const show = (item) => detail || chosen[item];
  // A row leaves out the day it was created: the task's own page has it.
  const dates = show('dates') ? taskDates(current).filter((date) => date.kind !== 'created') : [];
  const client = showClient && show('client') && current.client_slug;
  const project = showProject && show('project') && current.project_id;
  // A closed task (done, or not planned) has no work to start: the agent buttons and menu items are left out.
  const closed = current.state === 'done';

  const moreMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[
          // A phone's row has only this menu, so the row's quick buttons are in it too (hidden where the buttons show).
          detail ? [] : [
            closed ? null : <DropdownMenuItem key="focus" className="md:hidden" onSelect={() => change({ focus: !current.focus })}><Target /> {current.focus ? 'Remove from focus' : 'Add to focus'}</DropdownMenuItem>,
            <PhoneMenuSection key="plan" icon={<CalendarPlus />} label="Plan for"><PlanItems task={current} onPlan={(day) => change({ planned_for: day })} /></PhoneMenuSection>,
            closed ? null : (
              <PhoneMenuSection key="snooze" icon={<Moon />} label="Snooze">
                <SnoozeItems sleeping={Boolean(current.snoozed)} hint="Only in pm" onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} onPickTime={() => setSnoozing(true)} />
              </PhoneMenuSection>
            ),
            canChangeDueDate(current) ? <PhoneMenuSection key="due" icon={<CalendarClock />} label="Due date"><DueItems task={current} onChange={(day) => change({ due_date: day })} /></PhoneMenuSection> : null,
          ],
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
          [current.kind !== 'pr' ? <DropdownMenuItem key="wrap-up" asChild><Link href={`/workflows/wrap-up?task=${current.id}`}><PackageCheck /> Wrap up…</Link></DropdownMenuItem> : null, <DropdownMenuItem key="note" onSelect={() => startNote()}><NotebookPen /> New note…</DropdownMenuItem>],
          [current.url ? <DropdownMenuItem key="source" asChild><a href={sourceUrl(current, links)} {...linkTarget(sourceUrl(current, links))}><BrandIcon source={current.source} /> Open in {sourceLabels[current.source]}</a></DropdownMenuItem> : null],
          [canDeleteTask(current) ? <DropdownMenuItem key="delete" variant="destructive" onSelect={() => remove({ leave: detail })}><Trash2 /> {current.source === 'github' ? 'Close as not planned…' : 'Delete task…'}</DropdownMenuItem> : null],
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const dialogs = (
    <>
      <LaunchDialog taskId={current.id} open={editing} onOpenChange={setEditing} />
      {snoozing ? <SnoozePicker current={current.snoozed_until} onClose={() => setSnoozing(false)} onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} /> : null}
      {waiting ? <WaitingDialog task={current} open={waiting} onOpenChange={setWaiting} onSave={(fields) => change({ status: 'waiting', ...fields })} /> : null}
      {subtasking ? <NewTaskDialog parent={current} open={subtasking} onOpenChange={setSubtasking} /> : null}
      {parenting ? <ParentDialog task={current} open={parenting} onOpenChange={setParenting} onChoose={(parent) => change({ parent_id: parent })} /> : null}
      {detailing ? <TaskDetailsDialog task={current} open={detailing} onOpenChange={setDetailing} onSave={(fields) => change(fields, { undoable: false })} /> : null}
      {renaming ? <EditTitleDialog task={current} open={renaming} onOpenChange={setRenaming} onSave={(title) => change({ title })} /> : null}
      {moving ? <MoveDialog task={current} open={moving} onOpenChange={setMoving} onMove={(project) => change({ project })} /> : null}
    </>
  );

  // With a row focused (arrows, see AppShell's list keys): Space or x marks done, s snoozes, d the due date, p plans, a starts an agent.
  function onRowKey(event) {
    if (event.target !== fold.current || event.metaKey || event.ctrlKey || event.altKey || selecting) return;
    const open = (name) => fold.current.querySelector(`[data-key="${name}"]`)?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    // A click on a row's blank space focuses it too, and Space there is someone scrolling.
    if (event.key === ' ' && byPointer.current) return;
    if ((event.key === ' ' || event.key === 'x') && current.state !== 'done' && current.kind !== 'pr' && canChangeStatus(current)) change({ status: 'done' });
    else if (event.key === 's') open('snooze');
    else if (event.key === 'd') open('due');
    else if (event.key === 'p') open('plan');
    else if (event.key === 'a' && canLaunch && !closed) launch({ taskId: current.id, repos, newThread: hasThread, onStarted: started });
    else return;
    event.preventDefault();
  }

  useRowKeys(fold, onRowKey);

  if (detail) return <DetailHeader task={current} links={links} change={change} moreMenu={moreMenu} dialogs={dialogs} body={body}>{children}</DetailHeader>;

  return (
    <li ref={fold} className="task-row" tabIndex={-1} data-list-row data-task-id={current.id} onPointerDown={() => { byPointer.current = true; }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) byPointer.current = false; }} onClickCapture={onPick ? (event) => {
      // ⌘-click on a link keeps its meaning (a new tab).
      if (!(event.shiftKey || event.metaKey || event.ctrlKey) || event.target.closest('button, input') || ((event.metaKey || event.ctrlKey) && event.target.closest('a'))) return;
      event.preventDefault();
      event.stopPropagation();
      window.getSelection()?.removeAllRanges();
      onPick(current.id, event.shiftKey);
    } : undefined} {...(closed || selecting || needs ? {} : dragProps(current))} data-snoozed={asleep(current) || undefined} data-leaving={leaving || undefined} aria-hidden={leaving || undefined} style={depth ? { paddingLeft: `${1.25 + depth * 1.75}rem` } : undefined}>
      <div className="flex min-w-0 flex-1 items-start gap-3 md:items-center">
        {lead ? <div className="pt-1 md:pt-0">{lead}</div> : null}
        <div className="pt-0.5 md:pt-0"><StateButton task={current} onChange={change} /></div>
        <div className="min-w-0 md:flex md:flex-1 md:flex-wrap md:items-center md:justify-between md:gap-x-4 md:gap-y-1">
          <div className="flex items-start gap-1.5 md:min-w-48 md:max-w-full md:flex-auto">
            {rowPriority(current) ? <span className="mt-0.5 flex shrink-0" title={priorityLabel(current.priority)}><PriorityMark priority={current.priority} /></span> : null}
            <Link href={`/tasks/${current.id}`} className={`task-title hover:underline ${current.state === 'done' ? 'text-muted-foreground line-through' : ''}`}>
              {current.title}
            </Link>
          </div>
          <div className="task-meta">
            {highlight && current.focus && !closed ? <span className="inline-flex items-center text-warning" title="Focus"><Target className="size-3" aria-hidden="true" /><span className="sr-only">Focus</span></span> : null}
            {client && !project ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
            {project ? <ProjectPill id={current.project_id} name={current.project_name} client={client ? current.client_name : undefined} color={client ? clientColor(current) : undefined} /> : null}
            {assigned && show('assigned') && assignedLabel(current) && !(bareAssigner && !current.assigned_by) ? (
              <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info" title={`${assignedLabel(current)}${current.assigned_at ? `, ${timeAgo(current.assigned_at)}` : ''}`}>
                <UserRound className="size-3" aria-hidden="true" />{bareAssigner ? current.assigned_by : assignedLabel(current)}
              </Badge>
            ) : null}
            {acknowledge ? <GotIt task={current} /> : null}
            <HoldBadge task={current} hideSnoozeEnded={hideSnoozeEnded} />
            {detail || !show('source') ? null : <SourceBadge task={current} plain={!show('source_logo')} iconOnly={show('source_logo')} />}
            {!depth && current.parent_title ? (
              current.parent_id
                ? <Link href={`/tasks/${current.parent_id}`} className="hover:text-foreground">Part of {current.parent_title}</Link>
                : <span>Part of {current.parent_title}</span>
            ) : null}
            {current.recurring ? <span title={current.recurring_label ? `Repeats: ${current.recurring_label}` : 'Repeats on a schedule'} className="inline-flex items-center gap-1"><Repeat2 className="size-3" aria-hidden="true" />Recurring</span> : null}
            {current.blocked_by?.length ? <span title={`Waiting on ${current.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`} className="inline-flex items-center gap-1 text-warning"><Ban className="size-3" aria-hidden="true" />Blocked by {current.blocked_by.map((blocker) => blocker.id).join(', ')}</span> : null}
            <Progress task={current} detail={detail} agent={show('agent')} pullRequest={show('pull_request')} />
            {current.subtask_count ? <span>{current.subtask_count} open {current.subtask_count === 1 ? 'subtask' : 'subtasks'}</span> : null}
            {current.section ? <span>{current.section}</span> : null}
            <TaskFacts task={current} />
            {dates.filter((date) => !(highlight && (date.kind === 'planned' || date.kind === 'missed')) && !(day && date.day === day && (date.kind === 'due' || date.kind === 'planned'))).map((date) => <span key={date.kind} className={date.kind === 'overdue' || date.kind === 'missed' ? 'font-medium text-danger' : date.kind === 'planned' ? 'text-foreground' : undefined}>{date.text}</span>)}
            {note}
          </div>
          {current.new_reply ? <div className="mt-2 md:basis-full"><ReplyOutcomes task={current} change={change} /></div> : null}
          {needs && !selecting ? <div className="mt-2 min-w-0 empty:hidden md:basis-full"><NeedsDetail task={current} item={needs} change={change} /></div> : null}
        </div>
      </div>
      {selecting ? null : <div className={`task-actions${detail ? ' flex-wrap' : ' hover-actions'}`}>
        {detail ? <DoneButton task={current} onChange={change} /> : null}
        {/* On a phone these are in the More menu; a task's own page keeps them. */}
        <div className={detail ? 'contents' : 'contents max-md:hidden'}>
          {closed ? null : (
            <Button type="button" variant="ghost" size="icon" className="size-8" onClick={() => change({ focus: !current.focus })}
              aria-label={current.focus ? 'Remove from focus' : 'Add to focus'} title={current.focus ? 'Remove from focus' : 'Add to focus'}>
              <Target className={current.focus ? 'text-warning' : 'text-muted-foreground'} aria-hidden="true" />
            </Button>
          )}
          <PlanMenu task={current} dataKey="plan" onPlan={(day) => change({ planned_for: day })} />
          <SnoozeMenu task={current} buttonProps={{ 'data-key': 'snooze' }} onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} />
          {canChangeDueDate(current) ? <DueMenu task={current} dataKey="due" withDate={detail} onChange={(day) => change({ due_date: day })} /> : null}
          {compact || closed ? null : (
            // With an agent already on the task this starts another (the one working on it is opened from the More menu).
            <Button type="button" variant="outline" size="sm" disabled={!canLaunch} onClick={() => launch({ taskId: current.id, repos, newThread: hasThread, onStarted: started })}
              title={canLaunch ? (hasThread ? 'Start another agent for this task, in a new worktree' : 'Start an agent for this task in a new worktree') : 'Set the project\'s repository folder to launch work'}>
              <Rocket aria-hidden="true" /> {hasThread ? 'Start a new agent' : 'Start agent'}
            </Button>
          )}
        </div>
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

export default function TaskList({ tasks, links, showClient, showProject, highlight = false, empty = 'Nothing here.', selectable = true, assigned = false, bareAssigner = false, acknowledge = false, day = null, hideSnoozeEnded = false, limit = 0, needs = null }) {
  const { selecting, pick, lead, startButton, bar, shared, barAtPage } = useListSelection(tasks ?? []);
  const shown = useLeaving(tasks ?? []);
  const [rows, more] = useShowMore(nestTasks(shown.map((row) => row.item)), limit);
  if (!shown.length) return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const leavingIds = new Set(shown.filter((row) => row.leaving).map((row) => row.item.id));
  return (
    <div className="grid gap-2">
      {selectable && !shared && startButton ? <div className="justify-self-start">{startButton}</div> : null}
      <ul className="task-list">
        {rows.map(({ task, depth }) => (
          <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} showClient={showClient} showProject={showProject} depth={depth} highlight={highlight} selecting={selecting} lead={lead(task)} leaving={leavingIds.has(task.id)} assigned={assigned} bareAssigner={bareAssigner} day={day} hideSnoozeEnded={hideSnoozeEnded} acknowledge={acknowledge} needs={needs?.[task.id] ?? null} onPick={selectable ? pick : null} />
        ))}
      </ul>
      {more}
      {barAtPage ? null : bar}
    </div>
  );
}
