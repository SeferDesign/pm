import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Button } from '../../components/ui/button.js';
import ProjectCard from '../../components/ProjectCard.js';

export const metadata = { title: 'Projects' };

const statuses = { active: 'Active', paused: 'Paused', done: 'Done', all: 'All' };

export default async function ProjectsPage({ searchParams }) {
  const params = await searchParams;
  const status = params.status || 'active';
  const [{ data, error }, links] = await Promise.all([getApiData(`/projects${query({ status })}`), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Projects" description="A project gathers a client's notes file, GitHub repository and ClickUp list, plus the folder where its code lives.">
        <Button asChild size="sm"><Link href="/projects/new"><Plus aria-hidden="true" /> Add project</Link></Button>
      </PageHeading>
      <nav className="filter-row text-sm" aria-label="Project status">
        {Object.entries(statuses).map(([value, label]) => (
          <Link key={value} href={`/projects?status=${value}`} className={value === status ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}>{label}</Link>
        ))}
      </nav>
      {data.length ? <div className="project-grid">{data.map((project) => <ProjectCard key={project.id} project={project} links={links} />)}</div> : <p className="text-sm text-muted-foreground">No projects.</p>}
    </>
  );
}
