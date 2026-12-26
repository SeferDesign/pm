import Link from 'next/link';
import { clientColor, today } from '../lib/format.js';
import { targetSummary } from '../lib/timeline.js';
import { quickLinks } from '../lib/quicklinks.js';
import ProjectProgress from './ProjectProgress.js';
import QuickLinks from './QuickLinks.js';
import LateChip from './LateChip.js';
import ProjectRow from './ProjectActions.js';
import { ColorDot } from '@seferdesign/ui';

/** A project's line under its client's heading on the Projects page. The name's link covers the line; the quick links sit above it. */
export default function ProjectListRow({ project, links, pinned = false }) {
  const shortcuts = quickLinks([project], links);
  return (
    <li>
      <ProjectRow project={project} shortcuts={shortcuts} pinned={pinned}>
        <div className="relative flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-(--row-inset) py-2 text-sm hover:bg-muted/60">
          <ColorDot color={clientColor(project)} className="size-2" />
          <Link href={`/projects/${project.id}`} data-list-open className="font-medium after:absolute after:inset-0">{project.name}</Link>
          {project.status && project.status !== 'active' ? <span className="capitalize text-muted-foreground">{project.status}</span> : null}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <LateChip day={project.earliest_day} />
            {project.target_date ? <span>{targetSummary(project, today())}</span> : null}
            {project.repos?.length ? null : <span>No repository folder</span>}
            <ProjectProgress progress={project.progress} className="relative w-24" />
            {shortcuts.length ? <div className="relative"><QuickLinks items={shortcuts} compact /></div> : null}
            <span className="tabular-nums">{Number(project.open_count)} open</span>
          </div>
        </div>
      </ProjectRow>
    </li>
  );
}
