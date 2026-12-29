import { Suspense } from 'react';
import Link from 'next/link';
import { ChevronLeft, Plus } from 'lucide-react';
import { getApiData, getLinks, query } from '../../../lib/api.js';
import ClientForm from '../../../components/ClientForm.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import { SelectionBar, TaskSelection } from '../../../components/BulkBar.js';
import { asleep, today } from '../../../lib/format.js';
import { needsReason, rowWord } from '../../../lib/needs.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import SummaryPanel from '../../../components/SummaryPanel.js';
import Notice from '../../../components/Notice.js';
import { Badge, Button, Tabs, TabsContent, TabsList, TabsTrigger } from '@seferdesign/ui';
import ProjectCard from '../../../components/ProjectCard.js';
import ProjectTimeline from '../../../components/ProjectTimeline.js';
import { hasTimeline } from '../../../lib/timeline.js';
import ClientUsagePanel from '../../../components/ClientUsagePanel.js';
import RetainerPanel from '../../../components/RetainerPanel.js';
import ClientActions from '../../../components/ClientActions.js';
import ClientFacts from '../../../components/ClientFacts.js';
import EditKey from '../../../components/EditKey.js';
import TaskList from '../../../components/TaskList.js';

export const metadata = { title: 'Client' };

const tabs = ['work', 'projects', 'summary', 'notes', 'settings'];

/** A heading over one of the work lists. */
function Work({ title, href, children }) {
  return (
    <section className="grid gap-1" aria-label={title}>
      <h2 className="border-b border-divider px-3 pb-2 text-sm font-semibold">{href ? <Link href={href} className="hover:underline">{title}</Link> : title}</h2>
      {children}
    </section>
  );
}

export default async function ClientPage({ params, searchParams }) {
  const { slug } = await params;
  const asked = (await searchParams).tab;
  const tab = tabs.includes(asked) ? asked : 'work';
  const [{ data: client, error }, links, pmNotes, open, { data: preferences }, attention] = await Promise.all([getApiData(`/clients/${encodeURIComponent(slug)}`), getLinks(), getApiData(`/notes/pm?client=${encodeURIComponent(slug)}`),
    getApiData(`/tasks?client=${encodeURIComponent(slug)}&state=open&limit=500`), getApiData('/preferences'), getApiData(`/attention${query({ today: today() })}`)]);
  if (error) return <Notice>{error}</Notice>;
  // The projects still going that have a target date or a milestone, on one timeline.
  const timelined = client.projects.filter((project) => project.status !== 'done' && hasTimeline(project));
  const now = today();
  const listed = open.data || [];
  const needing = (attention.data?.sections || []).flatMap((section) => section.items.map((item) => ({ ...item, section: section.key }))).filter((item) => item.task?.client_slug === client.slug);
  // Merged work only waits to be wrapped up: it stays under its project, saying so.
  const merged = new Set(needing.filter((item) => item.section === 'wrap_up').map((item) => item.task.id));
  const yours = [...new Map(needing.filter((item) => item.section !== 'wrap_up').map((item) => [item.task.id, item])).values()];
  const mine = new Set(yours.map((item) => item.task.id));
  // Soonest due first, undated after, and what is snoozed last.
  const order = (left, right) => Number(asleep(left, now)) - Number(asleep(right, now)) || String(left.due_date || '9999').localeCompare(String(right.due_date || '9999'));
  const rank = { active: 0, paused: 1 };
  const projects = client.projects.filter((project) => project.status !== 'done').sort((left, right) => (rank[left.status] ?? 0) - (rank[right.status] ?? 0));
  const finished = client.projects.filter((project) => project.status === 'done');
  const rest = listed.filter((task) => !mine.has(task.id)).sort(order);
  const groups = [
    ...projects.map((project) => ({ key: project.id, title: project.name, href: `/projects/${project.id}`, tasks: rest.filter((task) => task.project_id === project.id) })),
    { key: 'none', title: 'No project', tasks: rest.filter((task) => !projects.some((project) => project.id === task.project_id)) }
  ].filter((group) => group.tasks.length);
  const words = Object.fromEntries(rest.map((task) => [task.id, rowWord(task, now, merged.has(task.id)) || { text: null }]));
  const reasons = Object.fromEntries(yours.map((item) => [item.task.id, needsReason(item) || { text: null }]));
  const card = (project) => <ProjectCard key={project.id} project={project} links={links} hideClient pinned={Boolean(preferences?.pinned_projects?.includes(project.id))} />;
  return (
    <TaskSelection tasks={[...yours.map((item) => item.task), ...rest]} barAtPage>
      <EditKey href={`/clients/${client.slug}?tab=settings`} />
      <div className="mx-auto grid w-full max-w-5xl gap-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            <Link href="/clients" className="-ml-1 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground max-sm:w-full"><ChevronLeft className="size-4" aria-hidden="true" />Clients</Link>
            <h1 className="text-2xl font-semibold leading-tight [overflow-wrap:anywhere]">{client.name}</h1>
            {client.status !== 'active' ? <Badge variant="secondary" className="capitalize">{client.status}</Badge> : null}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <ClientActions client={client} links={quickLinks(client.projects.filter((project) => project.status === 'active'), links, { prefix: false })} />
          </div>
        </div>
        {/* The other views are reached from the menu; once on one, the tabs lead between them and back. */}
        <Tabs key={tab} defaultValue={tab}>
          {tab === 'work' ? null : (
            <TabsList className="w-fit max-w-full justify-self-start overflow-x-auto">
              <TabsTrigger value="work">Work</TabsTrigger>
              <TabsTrigger value="projects">Projects</TabsTrigger>
              <TabsTrigger value="summary">Summary</TabsTrigger>
              <TabsTrigger value="notes">Notes</TabsTrigger>
              <TabsTrigger value="settings">Settings</TabsTrigger>
            </TabsList>
          )}
          <TabsContent value="work" className="grid gap-6">
            <ClientFacts client={client} />
            {yours.length ? <Work title="Your move"><TaskList tasks={yours.map((item) => item.task)} links={links} brief={reasons} /></Work> : null}
            {groups.map((group) => <Work key={group.key} title={group.title} href={group.href}><TaskList tasks={group.tasks} links={links} brief={words} showParent={false} /></Work>)}
            {!yours.length && !groups.length ? <p className="text-sm text-muted-foreground">No open tasks.</p> : null}
          </TabsContent>
          <TabsContent value="projects" className="grid gap-6 pt-2">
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
          </TabsContent>
          <TabsContent value="summary" className="pt-2"><SummaryPanel client={client.slug} /></TabsContent>
          <TabsContent value="notes" className="grid gap-6 pt-2">
            <NotesSection title="Written in pm" empty="No notes on this client yet." notes={pmNotes.data || []} new={<NewNoteButton client={client.slug} />} />
          </TabsContent>
          <TabsContent value="settings" className="pt-2"><ClientForm client={client} /></TabsContent>
        </Tabs>
      </div>
      <SelectionBar />
    </TaskSelection>
  );
}
