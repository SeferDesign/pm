import Link from 'next/link';
import { getApiData, getLinks } from '../../../lib/api.js';
import { notesFileUrl } from '../../../lib/format.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import NotesList from '../../../components/NotesList.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import QuickLinks from '../../../components/QuickLinks.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import Notice from '../../../components/Notice.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';
import ProjectLaunchButtons from '../../../components/ProjectLaunchButtons.js';
import TaskList from '../../../components/TaskList.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../components/ui/tabs.js';

export const metadata = { title: 'Project' };

export default async function ProjectPage({ params, searchParams }) {
  const { id } = await params;
  const { state = 'open', tab = 'tasks' } = await searchParams;
  const [{ data: project, error }, links, accountData, notes, pmNotes] = await Promise.all([getApiData(`/projects/${id}?state=${state}`), getLinks(), getApiData('/accounts'), getApiData(`/projects/${id}/notes`), getApiData(`/notes/pm?project=${id}`)]);
  if (error) return <Notice>{error}</Notice>;
  const accounts = accountData.data?.accounts || [];

  return (
    <>
      <PageHeading title={project.name} description={(
        <>
          <Link href={`/clients/${project.client_slug}`} className="hover:underline">{project.client_name}</Link>
          {project.status !== 'active' ? <span className="capitalize"> · {project.status}</span> : null}
          {project.description ? <> · {project.description}</> : null}
        </>
      )}>
        <NewTaskDialog client={{ slug: project.client_slug }} project={{ id: project.id }} />
        <ProjectLaunchButtons project={project} />
      </PageHeading>
      <QuickLinks items={quickLinks([{ ...project, notes_path: notes.data?.path }], links, { notesUrl: (path) => notesFileUrl(links, path), notesTab: `/projects/${project.id}?tab=notes` })} />
      <Tabs defaultValue={['tasks', 'notes', 'settings'].includes(tab) ? tab : 'tasks'}>
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="grid gap-3 pt-2">
          {!project.repos?.length ? (
            <p className="text-sm text-muted-foreground">
              Agents can&apos;t start from here yet. <Link href={`/projects/${project.id}?tab=settings`} className="underline-offset-4 hover:underline">Choose the repository folder in Settings.</Link>
            </p>
          ) : null}
          <nav className="filter-row text-sm" aria-label="Task state">
            {[['open', 'Open'], ['done', 'Closed'], ['completed', 'Completed'], ['not_planned', 'Not planned'], ['all', 'All']].map(([value, label]) => (
              <Link key={value} href={`/projects/${project.id}?state=${value}`} className={value === state ? 'font-semibold' : 'text-muted-foreground hover:text-foreground'}>{label}</Link>
            ))}
          </nav>
          <TaskList tasks={project.tasks} links={links} showClient={false} showProject={false} empty="No tasks." />
        </TabsContent>
        <TabsContent value="notes" className="grid gap-6 pt-2">
          <NotesSection title="Written in pm" empty="No notes on this project or its tasks yet." notes={pmNotes.data || []} new={<NewNoteButton project={project.id} />} />
          <NotesList notes={notes.data || { path: null, files: [] }} links={links} who={project.name} />
        </TabsContent>
        <TabsContent value="settings" className="pt-2">
          <ProjectForm project={project} accounts={accounts} notesRoot={links.notesRoot} />
        </TabsContent>
      </Tabs>
    </>
  );
}
