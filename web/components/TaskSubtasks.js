import { ChevronRight } from 'lucide-react';
import { canHaveSubtasks } from '../lib/format.js';
import NewTaskDialog from './NewTaskDialog.js';
import TaskList from './TaskList.js';

/** A task's subtasks: how many are done, the open ones, and the done ones folded. With none it is one "Add subtask" line. */
export default function TaskSubtasks({ task, links }) {
  const subtasks = task.subtasks || [];
  const addable = canHaveSubtasks(task);
  const add = addable ? <NewTaskDialog parent={{ id: task.id, title: task.title, source: task.source }} variant="ghost" className="font-normal text-muted-foreground" /> : null;
  if (!subtasks.length) return addable ? <div className="-ml-3">{add}</div> : null;
  const done = subtasks.filter((subtask) => subtask.state === 'done');
  const open = subtasks.filter((subtask) => subtask.state !== 'done');
  const list = (tasks) => <TaskList tasks={tasks} links={links} showClient={false} showProject={false} showParent={false} />;
  return (
    <section className="grid gap-1" data-testid="task-subtasks">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Subtasks <span className="ml-1.5 font-normal text-muted-foreground">{done.length} of {subtasks.length}</span></h2>
        {add}
      </div>
      {open.length ? <div className="-mx-(--row-inset)">{list(open)}</div> : null}
      {done.length ? (
        <details className="group">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-[0.8125rem] text-muted-foreground hover:text-foreground">
            <ChevronRight className="size-4 group-open:rotate-90" aria-hidden="true" />{done.length} done
          </summary>
          <div className="-mx-(--row-inset)">{list(done)}</div>
        </details>
      ) : null}
    </section>
  );
}
