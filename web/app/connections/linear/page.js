import Link from 'next/link';
import { Link2, Plus, RefreshCw } from 'lucide-react';
import { getApiData, getLinks } from '../../../lib/api.js';
import { clientColor, linkTarget, plural, sourceUrl } from '../../../lib/format.js';
import { newClientHref, newProjectHref } from '../../../lib/linear.js';
import BrandIcon from '../../../components/BrandIcon.js';
import Notice from '../../../components/Notice.js';
import { Badge } from '../../../components/ui/badge.js';
import { Button } from '../../../components/ui/button.js';

export const metadata = { title: 'Connections: Linear' };

const finished = (project) => ['completed', 'canceled'].includes(project.status_type);

function ClientDot({ client }) {
  return <span className="client-dot" style={{ backgroundColor: clientColor(client) }} />;
}

/** Where a Linear project stands in pm: the pm projects that follow it, or a way to make one. */
function ProjectState({ project }) {
  if (project.pm_projects.length) {
    return (
      <ul className="grid gap-1 text-sm">
        {project.pm_projects.map((own) => (
          <li key={own.id} className="inline-flex flex-wrap items-center gap-x-1.5">
            <Link2 className="size-3.5 text-success" aria-hidden="true" />
            <Link href={`/projects/${own.id}`} className="hover:underline">{own.name}</Link>
            <Link href={`/clients/${own.client_slug}`} className="text-muted-foreground hover:text-foreground">{own.client_name}</Link>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {project.via_team.length ? (
        <span className="text-xs text-muted-foreground">
          Read through its team by {project.via_team.map((own, index) => <span key={own.id}>{index ? ', ' : ''}<Link href={`/projects/${own.id}`} className="hover:text-foreground hover:underline">{own.name}</Link></span>)}
        </span>
      ) : null}
      <Button asChild size="sm" variant="outline"><Link href={newProjectHref(project)}><Plus aria-hidden="true" /> Create project</Link></Button>
    </div>
  );
}

export default async function LinearPage({ searchParams }) {
  const { show, refresh } = await searchParams;
  const [{ data, error }, links] = await Promise.all([getApiData(`/linear/overview${refresh ? '?refresh=true' : ''}`), getLinks()]);
  const open = (url) => { const href = sourceUrl({ source: 'linear', url }, links); return { href, ...linkTarget(href) }; };
  if (error) return <Notice>{error}</Notice>;
  const waiting = show === 'waiting';
  const projects = data.projects.filter((project) => !waiting || !project.pm_projects.length);
  const initiatives = data.initiatives.filter((initiative) => !waiting || !initiative.client);
  const accounts = new Set(data.projects.map((project) => project.account_id ?? 0).concat(data.initiatives.map((initiative) => initiative.account_id ?? 0)));
  const followed = data.projects.filter((project) => project.pm_projects.length).length;
  const tied = data.initiatives.filter((initiative) => initiative.client).length;
  return (
    <>
      <div className="section-heading">
        <div className="grid gap-1">
          <h2>Linear</h2>
          <p className="page-description">Every project and initiative your connected Linear accounts can see, and whether pm follows it. Creating a project or client here starts it tied to the Linear one.</p>
        </div>
        <Button asChild size="sm" variant="outline"><Link href={`/connections/linear?${new URLSearchParams({ ...(show && { show }), refresh: 'true' })}`}><RefreshCw aria-hidden="true" /> Refresh</Link></Button>
      </div>
      {!data.connected ? <Notice title="No Linear account connected">Connect one under Connections, Accounts to see its projects and initiatives here.</Notice> : (
        <>
          <nav className="filter-row text-sm" aria-label="Show">
            <Link href="/connections/linear" className={waiting ? 'text-muted-foreground hover:text-foreground' : 'font-semibold'}>All</Link>
            <Link href="/connections/linear?show=waiting" className={waiting ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}>Not in pm yet</Link>
          </nav>
          {data.problems.length ? <ul className="grid gap-1 text-sm text-danger">{data.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
          <section className="grid gap-3">
            <div className="section-heading">
              <h2>Projects</h2>
              <span className="section-note">{followed} of {data.projects.length} followed by a pm project</span>
            </div>
            {projects.length ? (
              <ul className="task-list">
                {projects.map((project) => (
                  <li key={project.slug_id} className="task-row">
                    <div className="min-w-0 flex-1">
                      <span className="task-title inline-flex flex-wrap items-center gap-2">
                        <BrandIcon source="linear" />
                        {project.url ? <a {...open(project.url)} className="hover:underline">{project.name}</a> : project.name}
                        {project.status ? <Badge variant={finished(project) ? 'outline' : 'info'}>{project.status}</Badge> : null}
                      </span>
                      <div className="task-meta">
                        {project.teams.length ? <span>{project.teams.map((team) => team.key).join(', ')}</span> : null}
                        {project.initiatives.length ? <span>In {project.initiatives.map((initiative) => initiative.name).join(', ')}</span> : null}
                        {accounts.size > 1 && project.account ? <span>{project.account}</span> : null}
                      </div>
                    </div>
                    <div className="task-actions min-w-0 shrink flex-wrap sm:max-w-[50%] sm:justify-end"><ProjectState project={project} /></div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{waiting ? 'Every Linear project is followed by a pm project.' : 'No projects.'}</p>}
          </section>
          <section className="grid gap-3">
            <div className="section-heading">
              <h2>Initiatives</h2>
              <span className="section-note">{tied} of {data.initiatives.length} tied to a pm client</span>
            </div>
            {initiatives.length ? (
              <ul className="task-list">
                {initiatives.map((initiative) => (
                  <li key={initiative.id} className="task-row">
                    <div className="min-w-0 flex-1">
                      <span className="task-title inline-flex flex-wrap items-center gap-2">
                        <BrandIcon source="linear" />
                        {initiative.url ? <a {...open(initiative.url)} className="hover:underline">{initiative.name}</a> : initiative.name}
                        {initiative.status ? <Badge variant={initiative.status === 'Completed' ? 'outline' : 'info'}>{initiative.status}</Badge> : null}
                      </span>
                      <div className="task-meta">
                        <span>{plural(initiative.project_count, 'project')}</span>
                        {accounts.size > 1 && initiative.account ? <span>{initiative.account}</span> : null}
                      </div>
                    </div>
                    <div className="task-actions min-w-0 shrink flex-wrap sm:max-w-[50%] sm:justify-end">
                      {initiative.client ? (
                        <span className="inline-flex items-center gap-1.5 text-sm">
                          <Link2 className="size-3.5 text-success" aria-hidden="true" />
                          <ClientDot client={initiative.client} />
                          <Link href={`/clients/${initiative.client.slug}`} className="hover:underline">{initiative.client.name}</Link>
                        </span>
                      ) : (
                        <Button asChild size="sm" variant="outline"><Link href={newClientHref(initiative)}><Plus aria-hidden="true" /> Create client</Link></Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted-foreground">{waiting ? 'Every Linear initiative is tied to a pm client.' : 'No initiatives. Some Linear plans do not have them.'}</p>}
          </section>
        </>
      )}
    </>
  );
}
