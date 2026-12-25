import Link from 'next/link';
import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import QuickLinks from '../../../components/QuickLinks.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import { clientColor, today } from '../../../lib/format.js';
import ProjectMenu from '../../../components/ProjectMenu.js';
import { ClientPill } from '../../../components/EntityPills.js';
import { hasTimeline, targetSourceText, targetSummary } from '../../../lib/timeline.js';
import { sourceLabels } from '../../../lib/format.js';
import Notice from '../../../components/Notice.js';
import NewTaskDialog from '../../../components/NewTaskDialog.js';
import ProjectProgress from '../../../components/ProjectProgress.js';
import ProjectTimeline from '../../../components/ProjectTimeline.js';
import ProjectForm from '../../../components/ProjectForm.js';
import ProjectNotifications from '../../../components/ProjectNotifications.js';
import ProjectLaunchButtons from '../../../components/ProjectLaunchButtons.js';
import TaskList from '../../../components/TaskList.js';
import { SelectButton, TaskSelection } from '../../../components/BulkBar.js';
import EditKey from '../../../components/EditKey.js';
import StateFilter from '../../../components/StateFilter.js';
import { asleep } from '../../../lib/format.js';
import { Tabs, TabsContent, TabsList, TabsTrigger, PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Project' };

/** The project's dates and how far along it is: a line from its start to its target with the milestones and today. Nothing until it has dates. */
function Timeline({ project }) {
  const now = today();
  const summary = [targetSummary(project, now), targetSourceText(project, sourceLabels)].filter(Boolean).join(', ');
  if (!hasTimeline(project)) return null;
  return (
    <section aria-label="Timeline" className="grid gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold">Timeline</h2>
        {summary ? <p className="text-sm text-muted-foreground">{summary}</p> : null}
      </div>
      <ProjectTimeline projects={[project]} today={now} />
      <ProjectProgress progress={project.progress} />
    </section>
  );
}

export default async function ProjectPage({ params, searchParams }) {
  const { id } = await params;
  const { state = 'open', tab = 'tasks' } = await searchParams;
  const [{ data: project, error }, links, accountData, pmNotes, notificationChoices, { data: preferences }] = await Promise.all([getApiData(`/projects/${id}?state=${state}`), getLinks(), getApiData('/accounts'), getApiData(`/notes/pm?project=${id}`), getApiData('/notifications/settings'), getApiData('/preferences')]);
  if (error) return <Notice>{error}</Notice>;
  const accounts = accountData.data?.accounts || [];
  // Notes have a tab only once there is one (New note is in the menu).
  const hasNotes = Boolean(pmNotes.data?.length);

  return (
    <>
      <EditKey href={`/projects/${project.id}?tab=settings`} />
      <PageHeading title={project.name} description={(
        <span className="flex flex-wrap items-center gap-2">
          <ClientPill slug={project.client_slug} name={project.client_name} color={clientColor(project)} />
          {project.status !== 'active' ? <span className="capitalize">{project.status}</span> : null}
          {project.description ? <span>{project.description}</span> : null}
        </span>
      )}>
        <NewTaskDialog client={{ slug: project.client_slug }} project={{ id: project.id }} />
        <ProjectLaunchButtons project={project} />
        <ProjectMenu project={project} pinned={Boolean(preferences?.pinned_projects?.includes(project.id))} />
      </PageHeading>
      <QuickLinks items={quickLinks([project], links)} />
      <Timeline project={project} />
      <Tabs defaultValue={['tasks', 'settings', ...(hasNotes ? ['notes'] : [])].includes(tab) ? tab : 'tasks'}>
        <TabsList>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          {hasNotes ? <TabsTrigger value="notes">Notes</TabsTrigger> : null}
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="tasks" className="grid gap-3 pt-2">
          {!project.repos?.length ? (
            <p className="text-sm text-muted-foreground">
              Agents can&apos;t start from here yet. <Link href={`/projects/${project.id}?tab=settings`} className="underline-offset-4 hover:underline">Choose the repository folder in Settings.</Link>
            </p>
          ) : null}
          <TaskSelection tasks={project.tasks}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SelectButton />
              <span className="ml-auto"><StateFilter path={`/projects/${project.id}`} state={state} /></span>
            </div>
            {/* What is snoozed goes to the bottom. */}
            <TaskList tasks={[...project.tasks].sort((left, right) => Number(asleep(left)) - Number(asleep(right)))} links={links} showClient={false} showProject={false}
              empty={state === 'open' ? <>No open tasks. <NewTaskDialog client={{ slug: project.client_slug }} project={{ id: project.id }} /></> : 'No tasks.'} />
          </TaskSelection>
        </TabsContent>
        <TabsContent value="notes" className="grid gap-6 pt-2">
          <NotesSection title="Written in pm" empty="No notes on this project or its tasks yet." notes={pmNotes.data || []} new={<NewNoteButton project={project.id} />} />
        </TabsContent>
        <TabsContent value="settings" className="pt-2">
          {notificationChoices.data?.project_event_types?.length ? <ProjectNotifications project={project} initial={notificationChoices.data} /> : null}
          <ProjectForm project={project} accounts={accounts} />
        </TabsContent>
      </Tabs>
    </>
  );
}
