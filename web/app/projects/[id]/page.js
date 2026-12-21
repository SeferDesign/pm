import Link from 'next/link';
import { Ruler } from 'lucide-react';
import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import QuickLinks from '../../../components/QuickLinks.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import { today } from '../../../lib/format.js';
import { hasTimeline, targetSourceText, targetSummary } from '../../../lib/timeline.js';
import { sourceLabels } from '../../../lib/format.js';
import Notice from '../../../components/Notice.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import ProjectProgress from '../../../components/ProjectProgress.js';
import ProjectTimeline from '../../../components/ProjectTimeline.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';
import MoveToPmPanel from '../../../components/MoveToPmPanel.js';
import ProjectNotifications from '../../../components/ProjectNotifications.js';
import ProjectLaunchButtons from '../../../components/ProjectLaunchButtons.js';
import TaskList from '../../../components/TaskList.js';
import { Button } from '../../../components/ui/button.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../components/ui/tabs.js';

export const metadata = { title: 'Project' };

/** The project's dates and how far along it is: a line from its start to its target with the milestones and today, or a nudge to set a target. */
function Timeline({ project }) {
  const now = today();
  const summary = [targetSummary(project, now), targetSourceText(project, sourceLabels)].filter(Boolean).join(' · ');
  if (!hasTimeline(project) && !project.progress?.total) return null;
  return (
    <section aria-label="Timeline" className="grid gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold">Timeline</h2>
        <p className="text-sm text-muted-foreground">{summary || <>No target date. <Link href={`/projects/${project.id}?tab=settings`} className="underline-offset-4 hover:underline">Set one in Settings.</Link></>}</p>
      </div>
      <ProjectTimeline projects={[project]} today={now} />
      <ProjectProgress progress={project.progress} />
    </section>
  );
}

export default async function ProjectPage({ params, searchParams }) {
  const { id } = await params;
  const { state = 'open', tab = 'tasks' } = await searchParams;
  const [{ data: project, error }, links, accountData, pmNotes, notificationChoices, conversion] = await Promise.all([getApiData(`/projects/${id}?state=${state}`), getLinks(), getApiData('/accounts'), getApiData(`/notes/pm?project=${id}`), getApiData('/notifications/settings'), getApiData(`/projects/${id}/conversion`)]);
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
        <Button asChild size="sm" variant="outline"><Link href={`/workflows/scope?project=${project.id}`}><Ruler aria-hidden="true" /> Scope Work</Link></Button>
        <ProjectLaunchButtons project={project} />
      </PageHeading>
      <QuickLinks items={quickLinks([project], links)} />
      <Timeline project={project} />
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
        </TabsContent>
        <TabsContent value="settings" className="pt-2">
          {notificationChoices.data?.project_event_types?.length ? <ProjectNotifications project={project} initial={notificationChoices.data} /> : null}
          <MoveToPmPanel project={project} conversion={conversion.data} />
          <ProjectForm key={`${conversion.data?.id}:${conversion.data?.status}`} project={project} accounts={accounts} />
        </TabsContent>
      </Tabs>
    </>
  );
}
