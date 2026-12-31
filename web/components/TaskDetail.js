'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ExternalLink, ChevronDown, Target, CornerDownRight } from 'lucide-react';
import { canChangeDueDate, canChangePriority, canMoveProject, dayWord, formatDate, linkTarget, shownState, sourceLabels, sourceUrl, stateLabels, today } from '../lib/format.js';
import { assigneesText, estimateText, priorityLabel, priorityLevel, progressChip } from '../lib/task-facts.js';
import { EstimateField } from './EstimateField.js';
import { ScheduleProperties } from './ScheduleFields.js';
import { DueMenu, PlanMenu } from './DayMenus.js';
import { PriorityMark, PriorityMenu } from './PriorityMenu.js';
import BrandIcon from './BrandIcon.js';
import CopyButton from './CopyButton.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import ReplyOutcomes from './ReplyOutcomes.js';
import StartAgentButtons from './StartAgentButtons.js';
import WaitingBanner from './WaitingBanner.js';
import { ProjectMenuValue } from './TaskPropertyValues.js';
import { useTaskPage } from './TaskPageContext.js';
import { Badge, Button } from '@seferdesign/ui';
import { StateButton, HoldBadge, DoneButton } from './TaskList.js';

/** One row of a task's properties: its name, and its value (below the name where the list is two columns, beside it in the sidebar). */
function Property({ label, children }) {
  return (
    <div className="grid min-w-0 content-start gap-0.5 lg:grid-cols-[5rem_minmax(0,1fr)] lg:items-center lg:gap-2">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm" style={{ overflowWrap: 'anywhere' }}>{children}</dd>
    </div>
  );
}

/** A folder's name (the last part of its path). */
const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

/** The task's number at its source ("#118"), which opens it there; a source without one is named. */
function SourceNumber({ task, href }) {
  const name = sourceLabels[task.source] || task.source;
  const number = /#\d+$/.exec(task.external_id || '')?.[0] || name;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <BrandIcon source={task.source} className="size-3.5 shrink-0" />
      {href ? <a href={href} {...linkTarget(href)} aria-label={`Open in ${name}`} title={`Open in ${name}`} className="inline-flex items-center gap-1 hover:underline">{number}<ExternalLink className="size-3 text-muted-foreground" aria-hidden="true" /></a> : <span>{number}</span>}
    </span>
  );
}

/** A folder by name, with its path to copy. */
function FolderName({ repo }) {
  return <span className="inline-flex items-center gap-1" title={repo}>{repoName(repo)}<CopyButton text={repo} label={`Copy the path of ${repoName(repo)}`} iconOnly /></span>;
}

/**
 * A task's properties as labelled rows in a column beside it (two or three columns under the description where the page is narrow):
 * its status, due day, repeat, timed agent, priority, estimate, client, project and labels; then its notes and its number at the source.
 * A row with nothing to say is left out. Behind "More": an unset priority or estimate, the folder, the plan, who it is for, how long it
 * has been going and the rest.
 */
function TaskProperties({ task, links, change, notes, className = '' }) {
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
  // One person who both has it and opened it is named once, as who has it.
  const names = (task.assignees || []).filter(Boolean);
  const same = names.length === 1 && task.author && names[0].toLowerCase() === task.author.toLowerCase();
  const opener = same ? null : task.author;
  const assignees = assigneesText(task, { always: true });
  const assigneeRow = assignees ? <Property label="Assignee"><span title={`Assigned to ${names.join(', ')}`}>{assignees}</span></Property> : null;
  const href = sourceUrl(task, links);
  const open = task.state !== 'done';
  const history = task.start_date ? [`${task.start_date > now ? 'Starts' : 'Started'}`, formatDate(task.start_date)] : task.source_created_at ? ['Created', formatDate(task.source_created_at)] : null;
  const rows = 'grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-1 lg:gap-y-2';
  const repos = task.project_repos || [];
  // When an agent starts by itself: shown when one is set, else under "More".
  const schedulable = open && task.kind !== 'pr' && (task.source === 'pm' || task.due_date || task.planned_for || task.schedule?.agent);
  const agentSchedule = schedulable ? <div className="col-span-full"><ScheduleProperties task={task} only="agent" /></div> : null;
  // How it repeats and the agent it starts are up with the due day once set; unset, they are behind "More" with the rest.
  const repeating = Boolean(task.recurring || task.schedule?.repeat);
  // A task made in pm can set its repeat; a source's own repeat is only said.
  const repeatRows = !open || task.kind === 'pr' || task.source !== 'pm'
    ? (task.recurring ? <Property label="Repeats">{task.recurring_label || 'On a schedule'}</Property> : null)
    : <ScheduleProperties task={task} Property={Property} />;
  const timed = Boolean(task.schedule?.agent);
  // So are a priority and an estimate: nothing to say, nothing up front.
  const prioritized = Boolean(priorityLevel(task.priority));
  const priorityRow = canChangePriority(task) && open
    ? <Property label="Priority"><PriorityMenu task={task} onChange={(priority) => change({ priority })} /></Property>
    : prioritized ? <Property label="Priority"><PriorityMark priority={task.priority} />{priorityLabel(task.priority)}</Property> : null;
  const estimateRow = open ? <Property label="Estimate"><EstimateField bare task={task} onChange={(minutes) => change({ estimate_minutes: minutes })} /></Property> : estimate ? <Property label="Estimate">{estimate}</Property> : null;
  return (
    <aside aria-label="Properties" className={className}>
      <dl className={rows}>
        <Property label="Status">
          <StateButton task={task} onChange={change} label={<span className="inline-block first-letter:uppercase" title={status ? state : undefined}>{status || state}</span>} />
        </Property>
        {/* A closed task (done, or not planned) keeps its due day as text: there is nothing left to change. */}
        {canChangeDueDate(task) && open
          ? <Property label="Due"><DueMenu task={task} withDate bare onChange={(day) => change({ due_date: day })} /></Property>
          : task.due_date ? <Property label="Due"><span title={task.state === 'done' ? undefined : 'Set at its source'}>{dayWord(task.due_date)}</span></Property> : null}
        {repeating ? repeatRows : null}
        {timed ? agentSchedule : null}
        {prioritized ? priorityRow : null}
        {estimate ? estimateRow : null}
        {task.client_slug ? <Property label="Client"><ClientPill slug={task.client_slug} name={task.client_name} task={task} /></Property> : null}
        {task.project_id ? <Property label="Project">{canMoveProject(task) ? <ProjectMenuValue task={task} change={change} /> : <ProjectPill id={task.project_id} name={task.project_name} />}</Property> : null}
        {(task.labels || []).length ? <Property label="Labels">{task.labels.slice(0, 6).map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}</Property> : null}
      </dl>
      <dl className={`${rows} mt-4 border-t border-divider pt-4`}>
        {notes?.length ? <Property label="Notes">{notes.map((note) => <Link key={note.id} href={`/notes/${note.id}`} className="min-w-0 truncate hover:underline">{note.title}</Link>)}</Property> : null}
        <Property label="Source"><SourceNumber task={task} href={href} /></Property>
        {showsMore ? (
          <>
            {prioritized ? null : priorityRow}
            {estimate ? null : estimateRow}
            {repos.length ? <Property label="Folder">{repos.map((repo) => <FolderName key={repo} repo={repo} />)}</Property> : null}
            {open ? <Property label="Planned"><PlanMenu task={task} withDate bare onPlan={(day) => change({ planned_for: day })} /></Property> : null}
            {assigneeRow}
            {progressChip(task) ? <Property label="Progress">{progressChip(task).title}</Property> : null}
            {repeating ? null : repeatRows}
            {timed ? null : agentSchedule}
            {open && task.show_on > now ? <Property label="Shows from">{dayWord(task.show_on)}</Property> : null}
            {task.parent_title ? <Property label="Part of">{task.parent_id ? <Link href={`/tasks/${task.parent_id}`} className="hover:underline">{task.parent_title}</Link> : task.parent_title}</Property> : null}
            {task.section ? <Property label="Section">{task.section}</Property> : null}
            {history ? <Property label={history[0]}>{history[1]}</Property> : null}
            {opener ? <Property label="Opened by">{opener}</Property> : null}
            {task.legacy_url ? <Property label="Moved from"><span className="inline-flex min-w-0 items-center gap-1.5"><BrandIcon source="linear" className="size-3.5 shrink-0" /><a href={task.legacy_url} {...linkTarget(task.legacy_url)} className="text-sm hover:underline">Linear</a></span></Property> : null}
            {repos.length ? null : <div className="col-span-full text-sm text-muted-foreground" data-testid="task-repos">Add a repository to the project to launch work.</div>}
          </>
        ) : null}
        {/* What blocks it or sets it aside is never folded away. */}
        {held ? <Property label={task.hold === 'in_review' ? 'In review' : 'Snoozed'}><HoldBadge task={task} /></Property> : null}
        {task.blocked_by?.length ? <Property label="Blocked by"><span className="text-warning" title={`Waiting on ${task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}`}>{task.blocked_by.map((blocker) => blocker.id).join(', ')}</span></Property> : null}
      </dl>
      <button type="button" aria-expanded={showsMore} onClick={() => setShowsMore((open) => !open)}
        className="mt-3 inline-flex cursor-pointer items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground">
        {showsMore ? 'Less' : 'More'}<ChevronDown className={`size-3 ${showsMore ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
    </aside>
  );
}

/**
 * A task's own page: a bar with the way back to its project and what to do, then two columns: the title, `intro` (the description and what
 * is asked) and `body` (the sections), with the properties beside them. Narrow, the properties come under the description.
 */
export default function DetailHeader({ task, links, change, moreMenu, dialogs, intro, body, notes, children }) {
  const page = useTaskPage();
  // Merge is the page's one filled button when there is something to merge.
  const merging = page?.details ? page.details.can_merge : Boolean(page?.pull && task.pr_status?.mergeable === 'mergeable' && task.pr_status?.checks !== 'failing');
  const back = task.project_id ? { href: `/projects/${task.project_id}`, label: task.project_name } : task.client_slug ? { href: `/clients/${task.client_slug}`, label: task.client_name } : { href: '/tasks', label: 'Tasks' };
  return (
    <div className="grid gap-6">
      <div className="-mx-4 -mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1 border-b border-divider px-4 pb-3 md:-mx-6 md:px-6">
        <Link href={back.href} className="-ml-1 mr-auto inline-flex min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4 shrink-0" aria-hidden="true" /><span className="truncate">{back.label}</span></Link>
        {children}
        <ReplyOutcomes task={task} change={change} />
        {/* Focus is set from the menu; while it is on, it shows here to turn off. */}
        {task.focus && task.state !== 'done' ? (
          <Button type="button" variant="ghost" size="sm" aria-pressed="true" onClick={() => change({ focus: false })} title="Remove from focus" className="text-warning"><Target aria-hidden="true" /> Focused</Button>
        ) : null}
        <DoneButton task={task} onChange={change} quiet />
        <StartAgentButtons task={task} variant={merging ? 'secondary' : 'default'} />
        {moreMenu}
      </div>
      <div className="grid gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,40rem)_14rem] lg:grid-rows-[auto_1fr] lg:justify-center">
        <header className="order-1 grid min-w-0 content-start gap-3 lg:col-start-1 lg:row-start-1">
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
          <h1 className="min-w-0 text-xl font-semibold leading-tight tracking-tight sm:text-2xl" style={{ overflowWrap: 'anywhere' }}>{task.title}</h1>
          {task.hold === 'waiting' && !task.snoozed && task.state !== 'done' ? <WaitingBanner task={task} change={change} /> : null}
          {intro}
        </header>
        <TaskProperties task={task} links={links} change={change} notes={notes} className="order-2 border-y border-divider py-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:content-start lg:self-start lg:border-y-0 lg:py-1 [&_[data-slot=badge]]:border-0! [&_[data-slot=badge]]:bg-transparent! [&_[data-slot=badge]]:p-0! [&_[data-slot=badge]]:text-sm! [&_[data-slot=badge]]:font-normal!" />
        <div className="order-3 grid min-w-0 content-start gap-7 lg:col-start-1 lg:row-start-2">{body}</div>
      </div>
      {dialogs}
    </div>
  );
}
