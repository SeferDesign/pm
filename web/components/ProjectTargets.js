import Link from 'next/link';
import { Flag } from 'lucide-react';
import { clientColor, formatDate, today as todayOf } from '../lib/format.js';
import { progressText } from '../lib/timeline.js';

/** One project's target date, as a row among the tasks: the project (its whole row opens it), whose it is, and how far along it is. */
export function ProjectTargetRow({ project, today = todayOf() }) {
  const late = project.target_date < today;
  return (
    <li className="task-row relative" data-project-target={project.id}>
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div className="pt-0.5"><Flag className="size-4 shrink-0" style={{ color: clientColor(project) }} aria-label="Project target date" /></div>
        <div className="min-w-0">
          <Link href={`/projects/${project.id}`} className="task-title after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-[3px] focus-visible:after:ring-inset focus-visible:after:ring-ring/50">
            <span className="sr-only">Target date: </span>{project.name}
          </Link>
          <div className="task-meta">
            <span>{project.client_name}</span>
            {progressText(project.progress) ? <span>{progressText(project.progress)}</span> : null}
          </div>
        </div>
      </div>
      <div className="task-actions">
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${late ? 'text-danger' : 'text-foreground'}`}>Target {formatDate(project.target_date)}</span>
      </div>
    </li>
  );
}

/** The projects whose target date falls in a list (a bucket of Upcoming, or a day of its calendar). */
export default function ProjectTargets({ projects, today }) {
  if (!projects?.length) return null;
  return <ul className="task-list">{projects.map((project) => <ProjectTargetRow key={project.id} project={project} today={today} />)}</ul>;
}
