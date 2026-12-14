import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import { Folder } from 'lucide-react';
import { canComment, canHaveSubtasks, costText, linkTarget, mayHavePictures, plural, sourceLabels, sourceUrl, tokensText } from '../../../lib/format.js';
import BrandIcon from '../../../components/BrandIcon.js';
import { Badge } from '../../../components/ui/badge.js';
import CopyButton from '../../../components/CopyButton.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import TaskDescription from '../../../components/TaskDescription.js';
import TaskComments from '../../../components/TaskComments.js';
import TaskLaunchButtons from '../../../components/TaskLaunchButtons.js';
import TaskPictures from '../../../components/TaskPictures.js';
import TaskThreads from '../../../components/TaskThreads.js';
import AgentRuns from '../../../components/AgentRuns.js';
import AssignedToYou from '../../../components/AssignedToYou.js';
import TaskList, { TaskRow } from '../../../components/TaskList.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';

export const metadata = { title: 'Task' };

/** A folder's name (the last part of its path). */
const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

export default async function TaskPage({ params }) {
  const { id } = await params;
  const [{ data: task, error }, links, notes, runs, usage] = await Promise.all([getApiData(`/tasks/${id}`), getLinks(), getApiData(`/notes/pm?task=${encodeURIComponent(id)}`), getApiData(`/tasks/${id}/runs`), getApiData(`/tasks/${id}/usage`)]);
  if (error) return <Notice>{error}</Notice>;
  const href = sourceUrl(task, links);

  return (
    <>
      <PageHeading title={task.title}>
        <TaskLaunchButtons task={task} />
      </PageHeading>
      <AssignedToYou task={task} />
      <ul className="task-list"><TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} detail /></ul>
      <TaskThreads task={task} />
      {mayHavePictures(task) ? <TaskPictures key={task.id} task={task} /> : null}
      <TaskDescription key={`${task.id}-${task.updated_at}`} task={task} />
      {canComment(task) ? <TaskComments key={task.id} task={task} /> : null}
      <dl className="fact-list">
        {task.blocked_by?.length ? <><dt>Blocked by</dt><dd>{task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}</dd></> : null}
        {task.recurring ? <><dt>Repeats</dt><dd>{task.recurring_label || 'On a schedule'}</dd></> : null}
        {task.section ? <><dt>Section</dt><dd>{task.section}</dd></> : null}
      </dl>
      <NotesSection notes={notes.data || []} new={<NewNoteButton task={task.id} />} empty="No notes on this task yet." />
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
      <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-muted-foreground">
            <BrandIcon source={task.source} className="size-3" />{sourceLabels[task.source] || task.source}{task.kind === 'pr' ? ' pull request' : ''}
          </Badge>
          {task.external_id ? (href ? <a href={href} {...linkTarget(href)} className="hover:text-foreground hover:underline">{task.external_id}</a> : <span>{task.external_id}</span>) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 font-mono" data-testid="task-repos">
          {task.project_repos?.length
            ? task.project_repos.map((repo) => <span key={repo} className="inline-flex items-center gap-1" title={repo}><Folder className="size-3" aria-hidden="true" />{repoName(repo)}<CopyButton text={repo} label={`Copy the path of ${repoName(repo)}`} iconOnly /></span>)
            : <span className="font-sans">No repository set. Add one on the project to launch work.</span>}
        </div>
      </footer>
    </>
  );
}
