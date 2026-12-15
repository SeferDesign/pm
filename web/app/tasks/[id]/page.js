import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import { Folder } from 'lucide-react';
import { canComment, canHaveSubtasks, linkTarget, mayHavePictures, sourceLabels, sourceUrl, timeAgo } from '../../../lib/format.js';
import { commentChip } from '../../../lib/task-facts.js';
import BrandIcon from '../../../components/BrandIcon.js';
import { Badge } from '../../../components/ui/badge.js';
import CopyButton from '../../../components/CopyButton.js';
import Notice from '../../../components/Notice.js';
import TaskDescription from '../../../components/TaskDescription.js';
import TaskComments from '../../../components/TaskComments.js';
import TaskLaunchButtons from '../../../components/TaskLaunchButtons.js';
import { TaskPicturesProvider } from '../../../components/TaskPictures.js';
import TaskPullRequests from '../../../components/TaskPullRequests.js';
import TaskThreads from '../../../components/TaskThreads.js';
import AssignedToYou from '../../../components/AssignedToYou.js';
import TaskList, { TaskRow } from '../../../components/TaskList.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';

export const metadata = { title: 'Task' };

/** A folder's name (the last part of its path). */
const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

export default async function TaskPage({ params }) {
  const { id } = await params;
  const [{ data: task, error }, links, notes] = await Promise.all([getApiData(`/tasks/${id}`), getLinks(), getApiData(`/notes/pm?task=${encodeURIComponent(id)}`)]);
  if (error) return <Notice>{error}</Notice>;
  const href = sourceUrl(task, links);

  return (
    <>
      <AssignedToYou task={task} />
      <ul className="task-list"><TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} detail><TaskLaunchButtons task={task} /></TaskRow></ul>
      <TaskPicturesProvider task={task} enabled={mayHavePictures(task)}>
        <TaskPullRequests task={task} />
        <TaskThreads task={task} />
      </TaskPicturesProvider>
      <TaskDescription key={`${task.id}-${task.updated_at}`} task={task} />
      {canComment(task) ? <TaskComments key={task.id} task={task} /> : null}
      {task.subtasks?.length || canHaveSubtasks(task) ? (
        <section className="grid gap-2">
          <div className="section-heading">
            <h2>Subtasks</h2>
            {canHaveSubtasks(task) ? <NewTaskDialog parent={{ id: task.id, title: task.title, source: task.source }} /> : null}
          </div>
          {task.subtasks?.length ? <TaskList tasks={task.subtasks} links={links} showClient={false} showProject={false} /> : null}
        </section>
      ) : null}
      <NotesSection notes={notes.data || []} new={<NewNoteButton task={task.id} />} empty={null} />
      <dl className="fact-list">
        {task.blocked_by?.length ? <><dt>Blocked by</dt><dd>{task.blocked_by.map((blocker) => `${blocker.id} ${blocker.title}`).join('; ')}</dd></> : null}
        {task.recurring ? <><dt>Repeats</dt><dd>{task.recurring_label || 'On a schedule'}</dd></> : null}
        {task.section ? <><dt>Section</dt><dd>{task.section}</dd></> : null}
        {task.author ? <><dt>Opened by</dt><dd>{task.author}</dd></> : null}
        {commentChip(task) ? <><dt>Last comment</dt><dd>{task.last_comment_mine ? 'You' : task.last_comment_by || 'Someone'}, {timeAgo(task.last_comment_at)}{task.comment_count ? ` · ${task.comment_count} ${task.comment_count === 1 ? 'comment' : 'comments'}` : ''}</dd></> : null}
      </dl>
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
