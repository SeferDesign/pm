import Link from 'next/link';
import { getApiData, getLinks } from '../../../lib/api.js';
import NewNoteButton from '../../../components/NewNoteButton.js';
import { NotesSection } from '../../../components/PmNotesList.js';
import DetailColumns from '../../../components/DetailColumns.js';
import { quickLinks } from '../../../lib/quicklinks.js';
import { formatDate, today } from '../../../lib/format.js';
import ProjectMenu from '../../../components/ProjectMenu.js';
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
import { SelectButton, SelectionBar, TaskSelection } from '../../../components/BulkBar.js';
import EditKey from '../../../components/EditKey.js';
import StateFilter from '../../../components/StateFilter.js';
import { asleep } from '../../../lib/format.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@seferdesign/ui';

export const metadata = { title: 'Project' };

/** The project's dates and how far along it is: a line from its start to its target with the milestones and today. Nothing until it has dates. */
function Timeline({ project }) {
  const now = today();
  const summary = [targetSummary(project, now), targetSourceText(project, sourceLabels)].filter(Boolean).join(', ');
  if (!hasTimeline(project)) return null;
  return (
    <section aria-label="Timeline" className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[0.78125rem] font-semibold text-muted-foreground">Timeline</h2>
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

  // Snoozed tasks go to the bottom. Among open ones, what is in progress has its own group.
  const tasks = [...project.tasks].sort((left, right) => Number(asleep(left)) - Number(asleep(right)));
  const started = tasks.filter((task) => task.state === 'active' && !asleep(task));
  const groups = started.length && started.length < tasks.length && state === 'open'
    ? [['In progress', started], ['Open', tasks.filter((task) => !started.includes(task))]]
    : [[null, tasks]];

  return (
    <TaskSelection tasks={project.tasks} barAtPage>
      <EditKey href={`/projects/${project.id}?tab=settings`} />
      <DetailColumns back={{ href: '/projects', label: 'Projects' }} title={project.name} description={project.description}
        facts={[
          ['Client', <Link key="client" href={`/clients/${project.client_slug}`} className="hover:underline">{project.client_name}</Link>],
          ['Target', project.target_date ? formatDate(project.target_date) : null],
          ['Status', project.status !== 'active' ? <span key="status" className="capitalize">{project.status}</span> : null]
        ]}
        links={quickLinks([project], links)}
        actions={<>
          <SelectButton />
          <span className="[&_button]:border-0 [&_button]:bg-transparent [&_button]:shadow-none"><StateFilter path={`/projects/${project.id}`} state={state} /></span>
          <NewTaskDialog icon client={{ slug: project.client_slug }} project={{ id: project.id }} />
          <ProjectLaunchButtons project={project} />
          <ProjectMenu project={project} pinned={Boolean(preferences?.pinned_projects?.includes(project.id))} />
        </>}>
      <Timeline project={project} />
      <Tabs defaultValue={['tasks', 'settings', ...(hasNotes ? ['notes'] : [])].includes(tab) ? tab : 'tasks'}>
        <TabsList className="w-fit justify-self-start">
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
          {groups.map(([name, list]) => (
            <section key={name ?? 'all'} aria-label={name ?? 'Tasks'} className="grid gap-1">
              {name ? <h2 className="text-[0.78125rem] font-semibold text-muted-foreground">{name}</h2> : null}
              <TaskList tasks={list} links={links} showClient={false} showProject={false}
                empty={state === 'open' ? <>No open tasks. <NewTaskDialog client={{ slug: project.client_slug }} project={{ id: project.id }} /></> : 'No tasks.'} />
            </section>
          ))}
        </TabsContent>
        <TabsContent value="notes" className="grid gap-6 pt-2">
          <NotesSection title="Written in pm" empty="No notes on this project or its tasks yet." notes={pmNotes.data || []} new={<NewNoteButton project={project.id} />} />
        </TabsContent>
        <TabsContent value="settings" className="pt-2">
          {notificationChoices.data?.project_event_types?.length ? <ProjectNotifications project={project} initial={notificationChoices.data} /> : null}
          <ProjectForm project={project} accounts={accounts} />
        </TabsContent>
      </Tabs>
      </DetailColumns>
      <SelectionBar />
    </TaskSelection>
  );
}
