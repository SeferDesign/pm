import Link from 'next/link';
import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import { appLink, canHaveSubtasks, costText, emptyValue, formatDate, linkTarget, plural, shownState, sourceLabels, sourceUrl, stateLabels, taskDates, timeAgo, tokensText } from '../../../lib/format.js';
import CopyButton from '../../../components/CopyButton.js';
import BrandIcon from '../../../components/BrandIcon.js';
import { Badge } from '../../../components/ui/badge.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import PullRequestActions from '../../../components/PullRequestActions.js';
import PullRequestStanding from '../../../components/PullRequestStanding.js';
import TaskDescription from '../../../components/TaskDescription.js';
import TaskLaunchButtons from '../../../components/TaskLaunchButtons.js';
import AgentRuns from '../../../components/AgentRuns.js';
import AssignedToYou from '../../../components/AssignedToYou.js';
import TaskList, { TaskRow } from '../../../components/TaskList.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';

export const metadata = { title: 'Task' };

export default async function TaskPage({ params }) {
  const { id } = await params;
  const [{ data: task, error }, links, notes, runs, usage] = await Promise.all([getApiData(`/tasks/${id}`), getLinks(), getApiData(`/notes/pm?task=${encodeURIComponent(id)}`), getApiData(`/tasks/${id}/runs`), getApiData(`/tasks/${id}/usage`)]);
  if (error) return <Notice>{error}</Notice>;

  return (
    <>
      <PageHeading title={task.title}>
        <TaskLaunchButtons task={task} />
      </PageHeading>
      <AssignedToYou task={task} />
      <ul className="task-list"><TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} detail /></ul>
      {task.kind === 'pr' ? <PullRequestActions task={task} /> : null}
      <dl className="fact-list">
        {task.blocked_by?.length ? <><dt>Blocked by</dt><dd>{task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}</dd></> : null}
        {task.recurring ? <><dt>Repeats</dt><dd>{task.recurring_label || 'On a schedule'}</dd></> : null}
        {task.parent_title ? <><dt>Part of</dt><dd>{task.parent_id ? <Link href={`/tasks/${task.parent_id}`} className="hover:underline">{task.parent_title}</Link> : task.parent_title}</dd></> : null}
        <dt>Client</dt><dd><Link href={`/clients/${task.client_slug}`} className="hover:underline">{task.client_name}</Link></dd>
        <dt>Project</dt><dd>{task.project_id ? <Link href={`/projects/${task.project_id}`} className="hover:underline">{task.project_name}</Link> : emptyValue}</dd>
        <dt>State</dt><dd>{stateLabels[shownState(task)] || task.state}{task.status ? ` (${task.status})` : ''}</dd>
        {task.start_date ? <><dt>Start</dt><dd>{formatDate(task.start_date)}</dd></> : task.source_created_at ? <><dt>Created</dt><dd>{formatDate(task.source_created_at)}</dd></> : null}
        {task.due_date ? <><dt>Due</dt><dd className={taskDates(task).some((date) => date.kind === 'overdue') ? 'font-medium text-danger' : undefined}>{formatDate(task.due_date)}</dd></> : null}
        <dt>Updated</dt><dd>{timeAgo(task.source_updated_at || task.updated_at)}</dd>
      </dl>
      <TaskDescription key={`${task.id}-${task.updated_at}`} task={task} />
      <dl className="fact-list">
        <dt>Source</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-muted-foreground"><BrandIcon source={task.source} className="size-3" />{sourceLabels[task.source] || task.source}{task.kind === 'pr' ? ' pull request' : ''}</Badge>
          {task.url ? <a href={sourceUrl(task, links)} {...linkTarget(sourceUrl(task, links))} className="hover:underline">{task.external_id}</a> : task.external_id}
        </dd>
        <dt>Branch</dt>
        <dd className="flex items-center gap-1 font-mono text-xs">{task.branch}<CopyButton text={task.branch} label="Copy branch name" iconOnly /></dd>
        <dt>{task.project_repos?.length > 1 ? 'Repositories' : 'Repository'}</dt>
        <dd className="font-mono text-xs">{task.project_repos?.length ? task.project_repos.map((repo) => <div key={repo}>{repo}</div>) : 'Not set. Add one on the project to launch work.'}</dd>
      </dl>
      <NotesSection notes={notes.data || []} new={<NewNoteButton task={task.id} />} empty="No notes on this task yet." />
      {task.pull_requests?.length ? (
        <section className="grid gap-2">
          <h2 className="text-lg font-semibold">Pull requests</h2>
          <PullRequestActions task={task} />
          <ul className="task-list">
            {task.pull_requests.map((pull) => (
              <li key={pull.id} className="task-row">
                <BrandIcon source="github" className="size-4" />
                <a href={pull.url} {...linkTarget(pull.url)} className="task-title hover:underline">{pull.title}</a>
                <div className="task-meta shrink-0 sm:ml-auto"><span>{pull.external_id}</span><span>{pull.status}</span><PullRequestStanding status={pull.pr_status} /></div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {usage.data?.totals.total_tokens ? (
        <section className="grid gap-1" data-testid="task-usage">
          <h2 className="text-lg font-semibold">Agent usage</h2>
          <p className="text-sm">
            <span className="font-medium tabular-nums">{costText(usage.data.totals)}</span> estimated cost · {tokensText(usage.data.totals.total_tokens)} tokens
            <span className="text-muted-foreground"> ({tokensText(usage.data.totals.input_tokens)} in, {tokensText(usage.data.totals.output_tokens)} out, {tokensText(usage.data.totals.cache_read_tokens + usage.data.totals.cache_creation_tokens)} cached) on <code>{usage.data.branch}</code>, over {plural(usage.data.by_day.length, 'day')}.</span>
          </p>
        </section>
      ) : null}
      {runs.data?.length ? (
        <section className="grid gap-2">
          <h2 className="text-lg font-semibold">Agent runs</h2>
          <AgentRuns runs={runs.data} />
        </section>
      ) : null}
      {task.thread_states?.length ? (
        <section className="grid gap-2">
          <h2 className="text-lg font-semibold">Agents in T3 Code</h2>
          <ul className="task-list">
            {task.thread_states.map((thread) => (
              <li key={thread.id} className="task-row">
                <a href={appLink(thread.link)} className="task-title hover:underline">{thread.title || thread.thread_id}</a>
                <div className="task-meta shrink-0 sm:ml-auto">
                  <span>{{ needs_you: 'needs you', working: 'working', idle: 'idle', settled: 'done with' }[thread.status] || thread.status}</span>
                  {thread.pr_url ? <a href={thread.pr_url} {...linkTarget(thread.pr_url)} className="hover:text-foreground">pull request</a> : null}
                  <span>checked {timeAgo(thread.checked_at)}</span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {task.subtasks?.length || canHaveSubtasks(task) ? (
        <section className="grid gap-2">
          <div className="section-heading">
            <h2>Subtasks</h2>
            {canHaveSubtasks(task) ? <NewTaskDialog parent={{ id: task.id, title: task.title, source: task.source }} /> : null}
          </div>
          {task.subtasks?.length ? <TaskList tasks={task.subtasks} links={links} showClient={false} showProject={false} /> : null}
        </section>
      ) : null}
      <section className="grid gap-2">
        <div className="section-heading"><h2>Prompt</h2><CopyButton text={task.prompt} label="Copy prompt" /></div>
        <pre className="prose-pre">{task.prompt}</pre>
      </section>
    </>
  );
}
