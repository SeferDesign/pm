import { Suspense } from 'react';
import Link from 'next/link';
import { CirclePause, Plus } from 'lucide-react';
import { getApiData, getLinks } from '../../../lib/api.js';
import ClientForm from '../../../components/ClientForm.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import DetailColumns from '../../../components/DetailColumns.js';
import { SelectButton, SelectionBar, TaskSelection } from '../../../components/BulkBar.js';
import { rhythmText } from '../../../lib/format.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import SummaryPanel from '../../../components/SummaryPanel.js';
import Notice from '../../../components/Notice.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from '@seferdesign/ui';
import ProjectCard from '../../../components/ProjectCard.js';
import ProjectTimeline from '../../../components/ProjectTimeline.js';
import { asleep, lateBefore, today } from '../../../lib/format.js';
import { hasTimeline } from '../../../lib/timeline.js';
import ClientUsagePanel from '../../../components/ClientUsagePanel.js';
import RetainerPanel from '../../../components/RetainerPanel.js';
import ClientMenu from '../../../components/ClientMenu.js';
import EditKey from '../../../components/EditKey.js';
import TaskList from '../../../components/TaskList.js';
import { scheduledDay } from '../../../lib/schedule.js';

export const metadata = { title: 'Client' };

export default async function ClientPage({ params, searchParams }) {
  const { slug } = await params;
  const { tab = 'work' } = await searchParams;
  const [{ data: client, error }, links, pmNotes, open, { data: preferences }] = await Promise.all([getApiData(`/clients/${encodeURIComponent(slug)}`), getLinks(), getApiData(`/notes/pm?client=${encodeURIComponent(slug)}`),
    getApiData(`/tasks?client=${encodeURIComponent(slug)}&state=open&limit=500`), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  // The projects still going that have a target date or a milestone, on one timeline.
  const timelined = client.projects.filter((project) => project.status !== 'done' && hasTimeline(project));
  // Where things stand, across every project: what is in progress and what is late.
  const now = today();
  const current = (open.data || []).filter((task) => task.project_id && (!asleep(task, now) && (task.state === 'active' || (task.hold !== 'waiting' && scheduledDay(task) && scheduledDay(task) < lateBefore()))));
  const rank = { active: 0, paused: 1 };
  const projects = client.projects.filter((project) => project.status !== 'done').sort((left, right) => (rank[left.status] ?? 0) - (rank[right.status] ?? 0));
  const finished = client.projects.filter((project) => project.status === 'done');
  const card = (project) => <ProjectCard key={project.id} project={project} links={links} hideClient pinned={Boolean(preferences?.pinned_projects?.includes(project.id))} />;
  return (
    <TaskSelection tasks={current} barAtPage>
      <EditKey href={`/clients/${client.slug}?tab=settings`} />
      <DetailColumns back={{ href: '/clients', label: 'Clients' }} title={client.name}
        facts={[
          ['Status', client.status !== 'active' ? <span key="status" className="capitalize">{client.status}</span> : null],
          ['Planned', client.rhythm?.length ? rhythmText(client.rhythm) : null]
        ]}
        links={quickLinks(client.projects.filter((project) => project.status === 'active'), links, { prefix: false })}
        actions={<>
          <SelectButton />
          <Button asChild size="sm" variant="ghost" data-slot="button"><Link href={`/workflows/client-pause?client=${client.slug}`}><CirclePause aria-hidden="true" /> {client.status === 'paused' ? 'Resume or hand off' : 'Hand off or pause'}</Link></Button>
          <NewTaskDialog icon client={{ slug: client.slug }} />
          <ClientMenu client={client} />
        </>}>
      <Tabs defaultValue={['work', 'summary', 'notes', 'settings'].includes(tab) ? tab : 'work'}>
        <TabsList className="w-fit justify-self-start">
          <TabsTrigger value="work">Work</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="work" className="grid gap-6 pt-2">
          <RetainerPanel client={client} />
          <Suspense><ClientUsagePanel client={client} /></Suspense>
          {timelined.length ? (
            <section className="grid gap-3" aria-label="Timeline">
              <h2 className="text-lg font-semibold">Timeline</h2>
              <div>
                <ProjectTimeline projects={timelined} today={today()} showNames />
              </div>
            </section>
          ) : null}
          {current.length ? (
            <section className="grid gap-3" aria-label="In progress and late">
              <h2 className="text-lg font-semibold">In progress and late</h2>
              <TaskList tasks={current} links={links} showClient={false} />
            </section>
          ) : null}
          {client.projects.length ? (
            <section className="grid gap-3" aria-label="Projects">
              <div className="section-heading">
                <h2 className="text-lg font-semibold">Projects</h2>
                <Button asChild size="sm" variant="outline"><Link href={`/projects/new?client=${client.slug}`}><Plus aria-hidden="true" /> Add project</Link></Button>
              </div>
              {projects.length ? <div className="project-grid">{projects.map(card)}</div> : null}
              {finished.length ? (
                <details className="group">
                  <summary className="w-fit cursor-pointer text-sm text-muted-foreground hover:text-foreground">Show done</summary>
                  <div className="project-grid mt-3">{finished.map(card)}</div>
                </details>
              ) : null}
            </section>
          ) : null}
        </TabsContent>
        <TabsContent value="summary" className="pt-2"><SummaryPanel client={client.slug} /></TabsContent>
        <TabsContent value="notes" className="grid gap-6 pt-2">
          <NotesSection title="Written in pm" empty="No notes on this client yet." notes={pmNotes.data || []} new={<NewNoteButton client={client.slug} />} />
        </TabsContent>
        <TabsContent value="settings" className="pt-2"><ClientForm client={client} /></TabsContent>
      </Tabs>
      </DetailColumns>
      <SelectionBar />
    </TaskSelection>
  );
}
