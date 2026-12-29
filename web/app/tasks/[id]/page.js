import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import { ChevronRight } from 'lucide-react';
import { canComment, canHaveSubtasks, mayHaveArtifacts } from '../../../lib/format.js';
import CopyButton from '../../../components/CopyButton.js';
import Notice from '../../../components/Notice.js';
import TaskDescription from '../../../components/TaskDescription.js';
import TaskComments from '../../../components/TaskComments.js';
import { TaskEmails } from '../../../components/EmailTasks.js';
import TaskLaunchButtons from '../../../components/TaskLaunchButtons.js';
import { TaskArtifacts, TaskArtifactsProvider } from '../../../components/TaskArtifacts.js';
import TaskPullRequests from '../../../components/TaskPullRequests.js';
import TaskWrapUp from '../../../components/TaskWrapUp.js';
import TaskThreads from '../../../components/TaskThreads.js';
import AssignedToYou from '../../../components/AssignedToYou.js';
import TaskList, { TaskRow } from '../../../components/TaskList.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import SawTask from '../../../components/SawTask.js';
import ViewingTask from '../../../components/ViewingTask.js';

export const metadata = { title: 'Task' };

export default async function TaskPage({ params }) {
  const { id } = await params;
  const [{ data: task, error }, links, notes] = await Promise.all([getApiData(`/tasks/${id}`), getLinks(), getApiData(`/notes/pm?task=${encodeURIComponent(id)}`)]);
  if (error) return <Notice>{error}</Notice>;

  return (
    <>
      <SawTask task={task} />
      <ViewingTask id={task.id} />
      <AssignedToYou task={task} />
      <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} detail
        body={(
          <>
            <TaskDescription key={`${task.id}-${task.updated_at}`} task={task} />
            {task.subtasks?.length || canHaveSubtasks(task) ? (
              <section className="grid gap-2">
                {task.subtasks?.length ? (
                  <div className="section-heading">
                    <h2>Subtasks</h2>
                    {canHaveSubtasks(task) ? <NewTaskDialog parent={{ id: task.id, title: task.title, source: task.source }} /> : null}
                  </div>
                ) : canHaveSubtasks(task) ? <div><NewTaskDialog parent={{ id: task.id, title: task.title, source: task.source }} variant="ghost" className="-ml-3 font-normal text-muted-foreground" /></div> : null}
                {task.subtasks?.length ? <TaskList tasks={task.subtasks} links={links} showClient={false} showProject={false} /> : null}
              </section>
            ) : null}
            <TaskArtifactsProvider task={task} enabled={mayHaveArtifacts(task)}>
              <TaskPullRequests task={task} />
              <TaskThreads task={task} />
              <TaskArtifacts />
            </TaskArtifactsProvider>
            <TaskEmails emails={task.emails} />
            <TaskWrapUp task={task} />
            {/* Making a note from a task is rare: with none, there is no section, and New note is in the More menu. */}
            {notes.data?.length ? <NotesSection notes={notes.data} new={<NewNoteButton task={task.id} iconOnly />} empty={null} /> : null}
            {canComment(task) ? <TaskComments key={task.id} task={task} /> : null}
            <details className="group grid gap-2">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
                <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />The prompt an agent would get
              </summary>
              <div className="flex justify-end"><CopyButton text={task.prompt} label="Copy prompt" /></div>
              <pre className="prose-pre">{task.prompt}</pre>
            </details>
          </>
        )}>
        <TaskLaunchButtons task={task} />
      </TaskRow>
    </>
  );
}
