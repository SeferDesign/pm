import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getApiData, getLinks } from '../../../lib/api.js';
import ClientForm from '../../../components/ClientForm.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import NotesList from '../../../components/NotesList.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import QuickLinks from '../../../components/QuickLinks.js';
import { notesFileUrl, plural, rhythmText } from '../../../lib/format.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import SummaryPanel from '../../../components/SummaryPanel.js';
import Notice from '../../../components/Notice.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import PageHeading from '../../../components/PageHeading.js';
import { Button } from '../../../components/ui/button.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../components/ui/tabs.js';
import ProjectCard from '../../../components/ProjectCard.js';
import ClientUsagePanel from '../../../components/ClientUsagePanel.js';
import RetainerPanel from '../../../components/RetainerPanel.js';

export const metadata = { title: 'Client' };

export default async function ClientPage({ params, searchParams }) {
  const { slug } = await params;
  const { tab = 'work' } = await searchParams;
  const [{ data: client, error }, links, notes, pmNotes] = await Promise.all([getApiData(`/clients/${encodeURIComponent(slug)}`), getLinks(), getApiData(`/clients/${encodeURIComponent(slug)}/notes`), getApiData(`/notes/pm?client=${encodeURIComponent(slug)}`)]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title={client.name} description={`${plural(client.projects.length, 'project')}${client.linear_initiative ? ` · Linear: ${client.linear_initiative.name || client.linear_initiative.id}` : ''}${client.clickup_workspace ? ` · ClickUp: ${client.clickup_workspace.name || client.clickup_workspace.id}` : ''}${client.rhythm?.length ? ` · Planned on ${rhythmText(client.rhythm)}` : ''}`}>
        <NewTaskDialog client={{ slug: client.slug }} />
        <Button asChild size="sm" variant="outline"><Link href={`/projects/new?client=${client.slug}`}><Plus aria-hidden="true" /> Add project</Link></Button>
      </PageHeading>
      <QuickLinks items={quickLinks(
        [{ name: client.name, notes_path: client.notes_folder }, ...client.projects.filter((project) => project.status === 'active')],
        links, { notesUrl: (path) => notesFileUrl(links, path), notesTab: `/clients/${client.slug}?tab=notes`, prefix: client.projects.length > 1 }
      )} />
      <Tabs defaultValue={['work', 'summary', 'notes', 'settings'].includes(tab) ? tab : 'work'}>
        <TabsList>
          <TabsTrigger value="work">Work</TabsTrigger>
          <TabsTrigger value="summary">Summary</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="work" className="grid gap-6 pt-2">
          <RetainerPanel client={client} />
          <ClientUsagePanel client={client} />
          <section className="grid gap-3">
            <h2 className="text-lg font-semibold">Projects</h2>
            {client.projects.length ? <div className="project-grid">{client.projects.map((project) => <ProjectCard key={project.id} project={project} links={links} />)}</div> : <p className="text-sm text-muted-foreground">No projects.</p>}
          </section>
        </TabsContent>
        <TabsContent value="summary" className="pt-2"><SummaryPanel client={client.slug} /></TabsContent>
        <TabsContent value="notes" className="grid gap-6 pt-2">
          <NotesSection title="Written in pm" empty="No notes on this client yet." notes={pmNotes.data || []} new={<NewNoteButton client={client.slug} />} />
          <NotesList notes={notes.data || { path: null, files: [] }} links={links} who={client.name} />
        </TabsContent>
        <TabsContent value="settings" className="pt-2"><ClientForm client={client} notesRoot={links.notesRoot} /></TabsContent>
      </Tabs>
    </>
  );
}
