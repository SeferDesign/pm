import Link from 'next/link';
import { CircleCheck, CircleDot, CirclePause, Layers, Plus, Ruler, SquareArrowOutUpRight, Users } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import FilterBar from '../../components/FilterBar.js';
import Notice from '../../components/Notice.js';
import FilterSelect from '../../components/FilterSelect.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import ProjectListRow from '../../components/ProjectListRow.js';
import { ColorDot, Button, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Projects' };

const statuses = { active: 'Active', paused: 'Paused', done: 'Done', all: 'All' };
const statusIcons = { active: <CircleDot className="text-warning" />, paused: <CirclePause className="text-muted-foreground" />, done: <CircleCheck className="text-success" />, all: <Layers /> };

export default async function ProjectsPage({ searchParams }) {
  const params = await searchParams;
  const status = params.status || 'active';
  const [{ data, error }, clients, links, { data: preferences }] = await Promise.all([getApiData(`/projects${query({ status, client: params.client, q: params.q })}`), getApiData('/clients'), getLinks(), getApiData('/preferences')]);
  const pins = preferences?.pinned_projects || [];
  if (error) return <Notice>{error}</Notice>;
  const groups = [...Map.groupBy(data, (project) => project.client_slug)]
    .sort(([, a], [, b]) => (a[0].client_name || '').localeCompare(b[0].client_name || ''));
  return (
    <>
      <PageHeading title="Projects">
        <Button asChild size="sm" variant="outline"><Link href="/workflows/scope"><Ruler aria-hidden="true" /> Scope a project</Link></Button>
        <Button asChild size="sm"><Link href="/projects/new"><Plus aria-hidden="true" /> Add project</Link></Button>
      </PageHeading>
      <FilterBar action="/projects" active={Boolean(params.q || params.client || params.status)} search={{ name: 'q', defaultValue: params.q, className: 'w-full sm:w-56' }}>
        <FilterSelect name="client" defaultValue={params.client || ''} className="w-48" aria-label="Client"
          options={[{ value: '', label: 'All clients', icon: <Users /> }, ...(clients.data || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))]} />
        <FilterSelect name="status" defaultValue={status} className="w-40" aria-label="Status"
          options={Object.entries(statuses).map(([value, label]) => ({ value, label, icon: statusIcons[value] }))} />
      </FilterBar>
      {data.length ? (
        <div className="grid gap-3">
          {groups.map(([slug, projects]) => {
            const name = projects[0].client_name || 'No client';
            return (
              <CollapsibleSection key={slug} id={`projects.${slug}`} title={name} action={slug ? (
                <>
                  <Button asChild size="icon" variant="ghost" className="size-7"><Link href={`/clients/${slug}`} title={`Open ${name}`} aria-label={`Open ${name}`}><SquareArrowOutUpRight aria-hidden="true" /></Link></Button>
                  <Button asChild size="icon" variant="ghost" className="size-7"><Link href={`/projects/new?client=${slug}`} title={`Add project for ${name}`} aria-label={`Add project for ${name}`}><Plus aria-hidden="true" /></Link></Button>
                </>
              ) : null}>
                <ul className="task-list">{projects.map((project) => <ProjectListRow key={project.id} project={project} links={links} pinned={pins.includes(project.id)} />)}</ul>
              </CollapsibleSection>
            );
          })}
        </div>
      ) : <p className="text-sm text-muted-foreground">No projects match.</p>}
    </>
  );
}
