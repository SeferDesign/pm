import { getApiData, getLinks } from '../../../lib/api.js';
import { ChevronRight } from 'lucide-react';
import { mayHaveArtifacts } from '../../../lib/format.js';
import CopyButton from '../../../components/CopyButton.js';
import Notice from '../../../components/Notice.js';
import TaskDescription from '../../../components/TaskDescription.js';
import TaskActivity from '../../../components/TaskActivity.js';
import TaskQuestions from '../../../components/TaskQuestions.js';
import TaskReviewCard from '../../../components/TaskReviewCard.js';
import TaskSubtasks from '../../../components/TaskSubtasks.js';
import { TaskPageProvider } from '../../../components/TaskPageContext.js';
import { TaskEmails } from '../../../components/EmailTasks.js';
import { TaskArtifacts, TaskArtifactsProvider } from '../../../components/TaskArtifacts.js';
import TaskPullRequests from '../../../components/TaskPullRequests.js';
import TaskWrapUp from '../../../components/TaskWrapUp.js';
import TaskThreads from '../../../components/TaskThreads.js';
import AssignedToYou from '../../../components/AssignedToYou.js';
import { TaskRow } from '../../../components/TaskList.js';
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
      <TaskPageProvider key={task.id} task={task}>
        <TaskRow key={`${task.id}-${task.updated_at}`} task={task} links={links} detail notes={notes.data || []}
          intro={(
            <>
              <TaskDescription key={`${task.id}-${task.updated_at}`} task={task} />
              <TaskQuestions task={task} />
            </>
          )}
          body={(
            <>
              <TaskArtifactsProvider task={task} enabled={mayHaveArtifacts(task)}>
                <TaskReviewCard task={task} />
                <TaskSubtasks task={task} links={links} />
                <TaskPullRequests task={task} />
                <TaskThreads task={task} />
                <TaskArtifacts />
              </TaskArtifactsProvider>
              <TaskActivity key={task.id} task={task} />
              <TaskEmails emails={task.emails} />
              <TaskWrapUp task={task} />
              <details className="group grid gap-2">
                <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden="true" />The prompt an agent would get
                </summary>
                <div className="flex justify-end"><CopyButton text={task.prompt} label="Copy prompt" /></div>
                <pre className="prose-pre">{task.prompt}</pre>
              </details>
            </>
          )} />
      </TaskPageProvider>
    </>
  );
}
