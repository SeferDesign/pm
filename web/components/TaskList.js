'use client';

import { useRowKeys } from '../lib/row-keys.js';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarPlus, Check, Rows3, Circle, CircleCheck, CircleDot, CircleX, Clipboard, Code, FolderInput, Link2, MessageSquare, MoreHorizontal, Ban, Rocket, RotateCcw, GitPullRequest, Target, SquareTerminal, Sun, Trash2, UserRound, Eye, GitBranch, Hourglass, Play, ListPlus, CornerDownRight, Clock, MessageSquareReply, Users, NotebookPen, Moon, ListChecks, Pencil, Search, SignalHigh, PackageCheck, Tags, Mail } from 'lucide-react';
import NeedsDetail from './NeedsDetail.js';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { taskWorkLeft } from '../lib/agent-runs.js';
import { appLink, assignedLabel, clientColor, canChangeDueDate, canChangePriority, canChangeStatus, canDeleteTask, canEditDetails, canEditTitle, canHaveSubtasks, canMoveProject, asleep, deleteWarning, heldFor, linkTarget, shortDay, shownState, sourceLabels, sourceUrl, stateLabels, taskDates, timeAgo, today } from '../lib/format.js';
import { withoutLeadIn } from '../lib/comment-draft.js';
import { firstPlainLine } from '../lib/next-task.js';
import { canResearch, chooseRepo, copyBranch, copyPrompt, copyTaskUrl, launch, research } from '../lib/launch.js';
import { standing } from '../lib/pullrequest.js';
import { assigneesText, commentChip, estimateText, priorityLabel, priorityLevel, priorityName, progressChip } from '../lib/task-facts.js';
import PullRequestLink from './PullRequestLink.js';
import { GotIt } from './AssignedToYou.js';
import { useListSelection } from './BulkBar.js';
import { DueItems, DueMenu, PhoneMenuSection, PlanItems, PlanMenu } from './DayMenus.js';
import { markActed, useFold, useLeaving } from './useLeaving.js';
import { cameFromApp } from '../lib/history.js';
import { dragProps } from '../lib/drag.js';
import { snoozeBack, statusBack } from '../lib/task-undo.js';
import { PriorityItems, PriorityMark } from './PriorityMenu.js';
import { useTaskPreview } from './TaskPreview.js';
import BrandIcon from './BrandIcon.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import LaunchDialog from './LaunchDialog.js';
import DetailHeader from './TaskDetail.js';
import MoveDialog from './MoveDialog.js';
import { useStartNote } from './NewNoteButton.js';
import NewTaskDialog from './NewTaskDialog.js';
import ParentDialog from './ParentDialog.js';
import ReplyOutcomes from './ReplyOutcomes.js';
import ScheduleMarks from './ScheduleMarks.js';
import { agentDateText } from '../lib/repeat.js';
import { useClock } from './LocaleProvider.js';
import SnoozeMenu, { snoozedUntilBrief, SnoozeItems, SnoozePicker } from './SnoozeMenu.js';
import WaitingDialog from './WaitingDialog.js';
import EditTitleDialog from './EditTitleDialog.js';
import TaskDetailsDialog from './TaskDetailsDialog.js';
import { agentMarkOf } from './agentMark.js';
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
function TaskFacts({ task, detail = false, lanes = false }) {
  const estimate = estimateText(task);
  const assignees = assigneesText(task, { always: detail });
  // A list row keeps a plain comment count in its own lane; a reply is something to say, so it stays with the words.
  const chip = commentChip(task);
  const comment = lanes && !chip?.reply ? null : chip;
  const progress = progressChip(task);
  return (
    <>
      {progress ? <span title={progress.title} className={`inline-flex items-center gap-1 ${progress.complete ? 'text-success' : ''}`}><ListChecks className="size-3" aria-hidden="true" />{progress.text}<span className="sr-only"> {progress.title}</span></span> : null}
      {estimate ? <span title="Estimate" className="inline-flex items-center gap-1"><Clock className="size-3" aria-hidden="true" /><span className="sr-only">Estimate </span>{estimate}</span> : null}
      {assignees ? <span title={`Assigned to ${(task.assignees || []).join(', ')}`} className="inline-flex items-center gap-1"><Users className="size-3" aria-hidden="true" /><span className="sr-only">Assigned to </span>{assignees}</span> : null}
      {comment ? (
        <span title={comment.title} className={`inline-flex items-center gap-1 ${comment.reply ? 'font-medium text-info' : ''}`}>
          {comment.email ? <Mail className="size-3" aria-hidden="true" /> : comment.reply ? <MessageSquareReply className="size-3" aria-hidden="true" /> : <MessageSquare className="size-3" aria-hidden="true" />}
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
export function StateButton({ task, onChange, label = null }) {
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
      <Badge variant="outline" className={`h-auto max-w-full gap-1 whitespace-normal px-1.5 py-0 text-[11px] font-normal ${due ? 'text-primary' : 'text-info'}`} title="Snoozed in pm only: nothing changed at its source">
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

/** The comment count in a row's comment lane; a reply is said with the row's words instead (`TaskFacts`). */
function CommentCount({ task }) {
  const comment = commentChip(task);
  if (!comment || comment.reply) return null;
  return <span title={comment.title} className="inline-flex items-center gap-1"><MessageSquare className="size-3" aria-hidden="true" />{comment.text}<span className="sr-only">{comment.title}</span></span>;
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
export function DoneButton({ task, onChange, quiet = false }) {
  if (task.state !== 'done') {
    if (task.kind === 'pr' || !canChangeStatus(task)) return null;
    if (quiet) return <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ status: 'done' })} title="Mark this task done"><Check aria-hidden="true" /> <span className="max-sm:sr-only">Mark done</span></Button>;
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
  if (body.wait_again) { fields.hold = 'waiting'; fields.new_reply = false; fields.email_reply = null; }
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

/**
 * `depth` indents a subtask under its parent; a subtask shown on its own says what it is part of instead. `detail` is the task's own page: it lays out the title, `children` (more buttons) with Done and Focus, its properties and `body` (the sections under them).
 * `compact` (a half-width column) drops the Start Agent button, which stays in the More menu. `selecting` (a list in select mode) leaves out the row's own buttons: the bar of the selection takes over.
 * `leaving` (a task that the list just dropped, kept for a moment) folds the row away. `lead` is a control placed before the status circle (End of Day's carry-over checkbox, a list's select mode) and `note` a line of meta added after the chips (why the task is listed).
 * `highlight` marks what needs attention (late in red, important in amber: Focus, Urgent or High priority), and Today's list also leaves out the day a task is planned for, and any time (the list is already by day, and where a task sits says it).
 */
/** The featured task's one line: its latest comment ("Jamie: …"), else how its description begins. Read only when `wanted`. */
function useExcerpt(task, wanted) {
  const [text, setText] = useState(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let live = true;
    const described = () => apiFetch(`/tasks/${task.id}`).then((found) => firstPlainLine(found.body));
    const latest = task.comment_count
      ? apiFetch(`/tasks/${task.id}/comments`).then((comments) => {
        const last = comments.at(-1);
        const line = last ? firstPlainLine(last.by_ai ? withoutLeadIn(last.body) : last.body) : null;
        return line ? `${last.by_ai ? 'AI' : last.author || 'Someone'}: ${line}` : described();
      }).catch(described)
      : described();
    latest.then((line) => live && setText(line)).catch(() => {});
    return () => { live = false; };
  }, [task.id, task.comment_count, wanted]);
  return wanted ? text : null;
}

/** The priority a list row marks with an icon, or null: only urgent and high, and never a finished task, so the list stays calm. */
const rowPriority = (task) => (task.state === 'done' ? null : { 4: 'urgent', 3: 'high' }[priorityLevel(task.priority)] || null);

export function TaskRow({ task, links, showClient = true, showProject = true, depth = 0, detail = false, highlight = false, compact = false, selecting = false, leaving = false, lead = null, assigned = false, bareAssigner = false, acknowledge = false, day = null, hideSnoozeEnded = false, note = null, body = null, intro = null, notes = null, needs = null, onPick = null, featured = false, showParent = true, brief = null, children }) {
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
  const excerpt = useExcerpt(task, featured);
  const clock = useClock();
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
  // The row's last lanes: the day it is due (or the missed plan, which is as late), in the same place on every list. Other dates are words.
  const shownDates = dates.filter((date) => !(highlight && (date.kind === 'planned' || date.kind === 'missed')) && !(day && date.day === day && (date.kind === 'due' || date.kind === 'planned')));
  const dueDate = shownDates.find((date) => date.kind === 'overdue' || date.kind === 'due') ?? shownDates.find((date) => date.kind === 'missed') ?? null;
  // A closed task (done, or not planned) has no work to start: the agent buttons and menu items are left out.
  const closed = current.state === 'done';
  const openSubtasks = (current.subtasks || []).filter((subtask) => subtask.state !== 'done');
  // One question for all of them, not one per subtask.
  async function startSubtasks() {
    const asked = await chooseRepo(repos, 'agent');
    if (asked.chosen) openSubtasks.forEach((subtask) => launch({ taskId: subtask.id, repo: asked.repo }));
  }

  const moreMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[
          // A task's own page has Mark done and the agent button in its bar, and the rest of what a row's buttons do here.
          detail && !closed ? [
            <DropdownMenuItem key="focus" onSelect={() => change({ focus: !current.focus })}><Target /> {current.focus ? 'Remove from focus' : 'Add to focus'}</DropdownMenuItem>,
            <DropdownMenuSub key="snooze">
              <DropdownMenuSubTrigger><Moon /> Snooze</DropdownMenuSubTrigger>
              <DropdownMenuSubContent><SnoozeItems sleeping={Boolean(current.snoozed)} hint="Only in pm" onSnooze={(day, at) => change({ snooze: day, ...(at && { snooze_at: at }) })} onPickTime={() => setSnoozing(true)} /></DropdownMenuSubContent>
            </DropdownMenuSub>
          ] : [],
          detail && !closed && openSubtasks.length ? [<DropdownMenuItem key="subtasks" disabled={!canLaunch} onSelect={startSubtasks} title="One agent and worktree per open subtask"><Rows3 /> Start {openSubtasks.length} {openSubtasks.length === 1 ? 'subtask' : 'subtasks'}</DropdownMenuItem>] : [],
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

  if (detail) return <DetailHeader task={current} links={links} change={change} moreMenu={moreMenu} dialogs={dialogs} intro={intro} body={body} notes={notes}>{children}</DetailHeader>;

  return (
    <li ref={fold} className={featured ? 'task-row group/featured bg-background! shadow-xs' : 'task-row'} tabIndex={-1} data-list-row data-task-id={current.id} onPointerDown={() => { byPointer.current = true; }}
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
        {brief ? (
          // Only the title and, at the end, the one thing about it that the list is for.
          <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
            <Link href={`/tasks/${current.id}`} className="task-title min-w-0 hover:underline">{current.title}</Link>
            {brief.text ? <span className={`shrink-0 text-xs ${{ danger: 'text-danger', primary: 'text-primary' }[brief.tone] || 'text-muted-foreground'}`}>{brief.text}</span> : null}
          </div>
        ) : <div className="row-body min-w-0 flex-1 md:flex md:flex-wrap md:items-center md:justify-between md:gap-x-4 md:gap-y-1">
          <div className="flex items-start gap-1.5 md:min-w-48 md:max-w-full md:flex-1">
            <Link href={`/tasks/${current.id}`} className={`task-title hover:underline ${current.state === 'done' ? 'text-muted-foreground line-through' : ''} ${featured ? 'font-semibold!' : ''}`}>
              {current.title}
            </Link>
          </div>
          {/* The same lanes on every list: what is going on in words, then comments, priority, project and date. */}
          <div className="task-meta">
            {highlight && current.focus && !closed ? <span className="inline-flex items-center text-warning" title="Focus"><Target className="size-3" aria-hidden="true" /><span className="sr-only">Focus</span></span> : null}
            {assigned && show('assigned') && assignedLabel(current) && !(bareAssigner && !current.assigned_by) ? (
              <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-info" title={`${assignedLabel(current)}${current.assigned_at ? `, ${timeAgo(current.assigned_at)}` : ''}`}>
                <UserRound className="size-3" aria-hidden="true" />{bareAssigner ? current.assigned_by : assignedLabel(current)}
              </Badge>
            ) : null}
            {acknowledge ? <GotIt task={current} /> : null}
            <HoldBadge task={current} hideSnoozeEnded={hideSnoozeEnded} />
            {detail || !show('source') ? null : <SourceBadge task={current} plain={!show('source_logo')} iconOnly={show('source_logo')} />}
            {showParent && !depth && current.parent_title ? (
              current.parent_id
                ? <Link href={`/tasks/${current.parent_id}`} className="hover:text-foreground">Part of {current.parent_title}</Link>
                : <span>Part of {current.parent_title}</span>
            ) : null}
            <ScheduleMarks task={current} />
            {current.blocked_by?.length ? <span title={`Waiting on ${current.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`} className="inline-flex items-center gap-1 text-warning"><Ban className="size-3" aria-hidden="true" />Blocked by {current.blocked_by.map((blocker) => blocker.id).join(', ')}</span> : null}
            <Progress task={current} detail={detail} agent={show('agent')} pullRequest={show('pull_request')} />
            {current.subtask_count ? <span>{current.subtask_count} open {current.subtask_count === 1 ? 'subtask' : 'subtasks'}</span> : null}
            {current.section ? <span>{current.section}</span> : null}
            <TaskFacts task={current} lanes />
            {shownDates.filter((date) => date !== dueDate).map((date) => <span key={date.kind} className={date.kind === 'missed' ? 'font-medium text-danger' : date.kind === 'planned' ? 'text-foreground' : undefined}>{date.text}</span>)}
            {note}
            <span className="row-lane row-lane-comment"><CommentCount task={current} /></span>
            <span className="row-lane row-lane-priority">{rowPriority(current) ? <span className="flex" title={priorityLabel(current.priority)}><PriorityMark priority={current.priority} /></span> : null}</span>
            <span className="row-lane row-lane-project">
              {client && !project ? <ClientPill slug={current.client_slug} name={current.client_name} short={current.client_abbreviation} task={current} /> : null}
              {project ? <ProjectPill id={current.project_id} name={current.project_name} client={client ? current.client_name : undefined} color={client ? clientColor(current) : undefined} /> : null}
            </span>
            <span className="row-lane row-lane-date">
              {dueDate ? (
                <span className={dueDate.kind === 'due' ? undefined : 'font-medium text-danger'} title={dueDate.kind === 'missed' ? 'Planned day' : 'Due date'}>
                  {dueDate.kind === 'due' ? <><span className="sr-only">Due </span>{agentDateText(current, dueDate.text.replace(/^Due /, ''), clock)}</> : dueDate.kind === 'missed' ? dueDate.text : agentDateText(current, dueDate.text, clock)}
                </span>
              ) : agentDateText(current, null, clock)}
            </span>
          </div>
          {excerpt ? <p className="truncate text-xs text-muted-foreground md:basis-full">{excerpt}</p> : null}
          {current.new_reply ? <div className="mt-2 md:basis-full"><ReplyOutcomes task={current} change={change} /></div> : null}
          {needs && !selecting ? <div className="mt-2 min-w-0 empty:hidden md:basis-full"><NeedsDetail task={current} item={needs} change={change} /></div> : null}
        </div>}
      </div>
      {selecting ? null : <div className={`task-actions${featured ? ' max-sm:flex-row-reverse max-sm:justify-end max-sm:pl-7' : ' hover-actions'}`}>
        {/* On a phone these are in the More menu. A featured task's wait until pointed at, so Start stands alone. */}
        <div className={featured ? 'flex items-center gap-1 max-md:hidden md:opacity-0 md:group-hover/featured:opacity-100 md:group-focus-within/featured:opacity-100' : 'contents max-md:hidden'}>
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
        {featured && current.kind !== 'pr' && canChangeStatus(current) && current.state === 'open' ? <Button type="button" size="sm" onClick={() => change({ status: 'in_progress' })}>Start</Button> : null}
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

export default function TaskList({ tasks, links, showClient, showProject, highlight = false, empty = 'Nothing here.', selectable = true, assigned = false, bareAssigner = false, acknowledge = false, day = null, hideSnoozeEnded = false, limit = 0, needs = null, showParent, brief = null }) {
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
          <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} showClient={showClient} showProject={showProject} depth={depth} highlight={highlight} selecting={selecting} lead={lead(task)} leaving={leavingIds.has(task.id)} assigned={assigned} bareAssigner={bareAssigner} day={day} hideSnoozeEnded={hideSnoozeEnded} acknowledge={acknowledge} needs={needs?.[task.id] ?? null} onPick={selectable ? pick : null} showParent={showParent} brief={brief?.[task.id] ?? null} />
        ))}
      </ul>
      {more}
      {barAtPage ? null : bar}
    </div>
  );
}
