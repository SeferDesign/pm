import Link from 'next/link';
import { CircleCheck, CircleDot, CirclePause, Layers, Plus } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import FilterSelect from '../../components/FilterSelect.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import ProjectCard from '../../components/ProjectCard.js';

export const metadata = { title: 'Projects' };

const statuses = { active: 'Active', paused: 'Paused', done: 'Done', all: 'All' };
const statusIcons = { active: <CircleDot className="text-amber-500" />, paused: <CirclePause className="text-muted-foreground" />, done: <CircleCheck className="text-emerald-500" />, all: <Layers /> };

export default async function ProjectsPage({ searchParams }) {
  const params = await searchParams;
  const status = params.status || 'active';
  const [{ data, error }, links] = await Promise.all([getApiData(`/projects${query({ status, q: params.q })}`), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Projects" description="A project gathers a client's GitHub repositories, ClickUp lists and other task sources, plus the folder where its code lives.">
        <Button asChild size="sm"><Link href="/projects/new"><Plus aria-hidden="true" /> Add project</Link></Button>
      </PageHeading>
      <form className="filter-row" action="/projects">
        <Input name="q" defaultValue={params.q || ''} placeholder="Search…" className="w-56" aria-label="Search" />
        <FilterSelect name="status" defaultValue={status} className="w-40" aria-label="Status"
          options={Object.entries(statuses).map(([value, label]) => ({ value, label, icon: statusIcons[value] }))} />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/projects" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      {data.length ? <div className="project-grid">{data.map((project) => <ProjectCard key={project.id} project={project} links={links} />)}</div> : <p className="text-sm text-muted-foreground">No projects match.</p>}
    </>
  );
}
