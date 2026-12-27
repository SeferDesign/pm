import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { lateBefore, shortDay } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { ColorDot } from '@seferdesign/ui';
import NewTaskDialog from './NewTaskDialog.js';

function TaskRow({ task, current }) {
  const overdue = task.due_date && task.due_date < lateBefore();
  return (
    <li>
      <Link href={`/tasks/${task.id}`} title={`${task.external_id}: ${task.title}`}
        className={cn('flex items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent', current && 'bg-accent font-medium')}>
        <BrandIcon source={task.source} className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{task.title}</span>
          {task.due_date ? <span className={cn('block text-xs', overdue ? 'text-danger' : 'text-muted-foreground')}>{overdue ? <span className="sr-only">Overdue </span> : null}{shortDay(task.due_date)}</span> : null}
        </span>
      </Link>
    </li>
  );
}

function TaskList({ tasks, currentTask }) {
  return tasks.length
    ? <ul className="grid gap-0.5">{tasks.map((task) => <TaskRow key={task.id} task={task} current={task.id === currentTask} />)}</ul>
    : <p className="px-1 py-1 text-xs text-muted-foreground">No open tasks</p>;
}

function TaskGroup({ title, href, color, tasks, currentTask, open = true }) {
  return (
    <details open={open} className="group/outline rounded-md">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-1 py-1 text-sm font-medium hover:bg-accent [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/outline:rotate-90" aria-hidden="true" />
        <ColorDot color={color} />
        {href ? <Link href={href} className="min-w-0 flex-1 truncate hover:underline">{title}</Link> : <span className="min-w-0 flex-1 truncate">{title}</span>}
        <span className="text-xs font-normal text-muted-foreground">{tasks.length}</span>
      </summary>
      {tasks.length
        ? <ul className="ml-3 grid gap-0.5 border-l border-border pl-1.5">{tasks.map((task) => <TaskRow key={task.id} task={task} current={task.id === currentTask} />)}</ul>
        : <p className="ml-6 py-1 text-xs text-muted-foreground">No open tasks</p>}
    </details>
  );
}

/**
 * Beside a note: its client's projects that are not finished, each with its open tasks. A note tied to a project shows just
 * that project. `outline` is what GET /notes/pm/:id/outline says. New tasks are made here without leaving the note: the
 * page refreshes and they show up.
 */
export default function NoteOutline({ outline, currentTask = null }) {
  const { client, project, projects, tasks } = outline;
  if (!client) return null;
  return (
    <aside aria-label={project ? `${project.name} tasks` : `${client.name} projects and tasks`} className="grid content-start gap-3 rounded-lg border border-border bg-card p-3 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-sm font-semibold">
          <Link href={project ? `/projects/${project.id}` : `/clients/${client.slug}`} className="hover:underline">{project ? project.name : client.name}</Link>
        </h2>
        <NewTaskDialog client={client} project={project} />
      </div>
      <div className="grid gap-1">
        {project
          ? <TaskList tasks={projects[0]?.tasks ?? []} currentTask={currentTask} />
          : projects.map((item) => <TaskGroup key={item.id} title={item.name} href={`/projects/${item.id}`} color={client.color} tasks={item.tasks} currentTask={currentTask} />)}
        {tasks.length ? <TaskGroup title="No project" color={null} tasks={tasks} currentTask={currentTask} /> : null}
        {!project && !projects.length && !tasks.length ? <p className="text-xs text-muted-foreground">No open projects or tasks.</p> : null}
      </div>
    </aside>
  );
}
