import Link from 'next/link';
import { clientColor, plural, today } from '../lib/format.js';
import { targetSummary } from '../lib/timeline.js';
import ProjectProgress from './ProjectProgress.js';
import { quickLinks } from '../lib/quicklinks.js';
import QuickLinks from './QuickLinks.js';
import LateChip from './LateChip.js';
import ProjectRow from './ProjectActions.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, ColorDot } from '@seferdesign/ui';

export default function ProjectCard({ project, links, hideClient = false, pinned = false }) {
  const shortcuts = quickLinks([project], links);
  return (
    <ProjectRow project={project} shortcuts={shortcuts} pinned={pinned}>
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <ColorDot color={clientColor(project)} className="size-2" />
          <Link href={`/projects/${project.id}`} data-list-open className="hover:underline">{project.name}</Link>
          {project.status && project.status !== 'active' ? <span className="text-sm font-normal capitalize text-muted-foreground">{project.status}</span> : null}
          <span className="ml-auto"><LateChip day={project.earliest_day} /></span>
        </CardTitle>
        <CardDescription className="flex flex-wrap gap-x-3">
          {hideClient ? null : <Link href={`/clients/${project.client_slug}`} className="hover:text-foreground" title={project.client_name} aria-label={project.client_name}>{project.client_abbreviation || project.client_name}</Link>}
          <span>{plural(Number(project.open_count), 'open task')}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2 px-4 text-xs text-muted-foreground empty:hidden">
        {shortcuts.length ? <QuickLinks items={shortcuts} compact /> : <span>No sources yet</span>}
        {project.target_date ? <p className="text-foreground">{targetSummary(project, today())}</p> : null}
        <ProjectProgress progress={project.progress} />
        {!project.repos?.length ? <span>No repository folder</span> : null}
      </CardContent>
    </Card>
    </ProjectRow>
  );
}
