import Link from 'next/link';
import { clientColor, notesFileUrl, plural, timeAgo } from '../lib/format.js';
import { quickLinks } from '../lib/quicklinks.js';
import QuickLinks from './QuickLinks.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';

export default function ProjectCard({ project, links }) {
  const shortcuts = quickLinks([{ ...project, notes_path: project.notes_file || project.client_notes_folder }], links, {
    notesUrl: (path) => notesFileUrl(links, path), notesTab: `/projects/${project.id}?tab=notes`
  });
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="flex items-center gap-2 text-base">
          <span className="client-dot" style={{ backgroundColor: clientColor(project) }} />
          <Link href={`/projects/${project.id}`} className="hover:underline">{project.name}</Link>
        </CardTitle>
        <CardDescription>
          <Link href={`/clients/${project.client_slug}`} className="hover:text-foreground">{project.client_name}</Link>
          {' · '}{plural(Number(project.open_count), 'open task')}
          {Number(project.active_count) ? ` · ${project.active_count} in progress` : ''}
        </CardDescription>
      </CardHeader>
      <CardContent className="px-4 text-xs text-muted-foreground">
        <div className="mb-2"><QuickLinks items={shortcuts} compact /></div>
        {!shortcuts.length ? 'No sources yet' : null}
        {project.last_activity_at ? ` · active ${timeAgo(project.last_activity_at)}` : ''}
        {!project.repos?.length ? ' · no repository folder' : project.repos.length > 1 ? ` · ${project.repos.length} folders` : ''}
      </CardContent>
    </Card>
  );
}
