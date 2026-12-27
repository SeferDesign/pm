import Link from 'next/link';
import { getApiData, getLinks, query } from '../lib/api.js';
import { ArrowDownAZ, ArrowUpDown, Bookmark, CalendarCheck, CalendarClock, CalendarOff, CalendarRange, CalendarX2, CircleCheck, CircleDot, CircleX, Circle, Clock, Eye, FolderKanban, Hourglass, Layers, Moon, SignalHigh, SignalLow, SignalMedium, Siren, SignalZero, Target, User, UserX, Users } from 'lucide-react';
import { asleep, sourceLabels, today } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { SelectButton, TaskSelection } from './BulkBar.js';
import FilterBar from './FilterBar.js';
import Notice from './Notice.js';
import NewTaskDialog from './NewTaskDialog.js';
import { SaveViewButton, ViewMenu } from './ViewActions.js';
import { ColorDot, Button, FilterMenu, PageHeading } from '@seferdesign/ui';
import SettingSelect from './SettingSelect.js';
import TaskList from './TaskList.js';

// `done` is every finished task; completed and not planned (closed without doing it) split it.
const states = { open: 'Open', active: 'In progress', waiting: 'Waiting', snoozed: 'Snoozed', in_review: 'In review', done: 'Closed', completed: 'Completed', not_planned: 'Not planned', all: 'All' };
const stateIcons = { open: <Circle />, waiting: <Hourglass className="text-warning" />, snoozed: <Moon className="text-info" />, in_review: <Eye className="text-info" />, active: <CircleDot className="text-warning" />, done: <CircleCheck className="text-success" />, completed: <CircleCheck className="text-success" />, not_planned: <CircleX className="text-muted-foreground" />, all: <Layers /> };

const dues = { overdue: 'Overdue', today: 'Due today', week: 'Due this week', none: 'No due date' };
const dueIcons = { '': <CalendarClock />, overdue: <CalendarX2 className="text-danger" />, today: <CalendarCheck />, week: <CalendarRange />, none: <CalendarOff /> };
const priorities = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' };
const priorityIcons = { '': <SignalHigh />, urgent: <Siren className="text-danger" />, high: <SignalHigh className="text-warning" />, medium: <SignalMedium />, low: <SignalLow />, none: <SignalZero className="text-muted-foreground" /> };
/** `sort` replaces the usual order (in progress and focus first, then soonest due). */
const sorts = { due: 'Due date', updated: 'Last updated', priority: 'Priority', title: 'Title' };
const sortIcons = { '': <ArrowUpDown />, due: <CalendarClock />, updated: <Clock />, priority: <SignalHigh />, title: <ArrowDownAZ /> };

/** What a filter says in a saved view: set filters only, the page's own defaults left out. */
const viewFilters = (values) => Object.fromEntries(Object.entries(values).filter(([key, value]) => value && value !== 'false' && !(key === 'state' && value === 'open')));

/** The choices for how long makes a task stale, with the current one in the list whatever it is. */
const staleOptions = (current) => Object.fromEntries([...new Set([7, 14, 30, 60, 90, 180, 365, current])].sort((a, b) => a - b).map((days) => [String(days), days === 1 ? '1 day' : `${days} days`]));

/** The Tasks page, filtered by its address (`params`), or, on a saved view's own page, by what `view` keeps. */
export default async function TasksView({ params: asked, view }) {
  const [clients, projects, assignees, preferences, links, settings] = await Promise.all([getApiData('/clients'), getApiData('/projects'), getApiData('/tasks/assignees'), getApiData('/preferences'), getLinks(), getApiData('/settings')]);
  const views = preferences.data?.saved_views ?? [];
  // Changing a filter on a view's page submits to /tasks, which leaves the view.
  const params = view ? view.filters : asked;
  const picked = params.state || 'open';
  // Waiting and In review are marks on open tasks, so they ask for the open ones that carry the mark.
  const held = ['waiting', 'snoozed', 'in_review'].includes(picked) ? picked : undefined;
  const filters = { client: params.client, source: params.source, state: held ? 'open' : picked, hold: held, focus: params.focus, stale: params.stale, q: params.q,
    project: params.project, due: params.due, priority: params.priority, assignee: params.assignee, unplanned: params.unplanned, sort: params.sort, today: today(), limit: 500 };
  const tasks = await getApiData(`/tasks${query(filters)}`);
  const staleDays = settings.data?.stale_days ?? 30;
  if (tasks.error) return <Notice>{tasks.error}</Notice>;
  const current = viewFilters({ q: params.q, client: params.client, project: params.project, source: params.source, state: params.state, focus: params.focus, stale: params.stale, due: params.due, priority: params.priority, assignee: params.assignee, unplanned: params.unplanned, sort: params.sort });
  // A sort alone does not narrow anything down.
  const filtered = Object.keys(current).some((key) => key !== 'sort');
  const people = assignees.data || [];
  const empty = filtered
    ? 'No tasks match. Clear the filters to see all.'
    : <>No open tasks yet. Connect GitHub, ClickUp, Linear, Jira or Bitbucket under <Link href="/connections/sources" className="underline underline-offset-4">Sources</Link> to pull in your assigned tasks, or add one here.</>;

  return (
    <TaskSelection tasks={tasks.data}>
      <PageHeading title={view?.name ?? 'Tasks'}>
        {picked === 'waiting' ? <Button asChild size="sm" variant="outline"><Link href="/workflows/waiting-sweep"><Hourglass aria-hidden="true" /> Follow-ups</Link></Button> : null}
        {view ? <ViewMenu views={views} view={view} /> : Object.keys(current).length ? <SaveViewButton views={views} filters={current} /> : null}
        {!view && views.length ? <Button asChild size="sm" variant="outline"><Link href="/tasks/views"><Bookmark aria-hidden="true" /> Views</Link></Button> : null}
        <NewTaskDialog icon />
      </PageHeading>
      {/* Select is at the left of the filter bar and everything else at the right (on a phone the filters wrap under it). */}
      <FilterBar action="/tasks" formKey={JSON.stringify(current)} active={filtered} start={<SelectButton />} search={{ name: 'q', defaultValue: params.q }} submit={null}>
          <FilterMenu key={JSON.stringify(current)}
            filters={[
              { name: 'state', label: 'State', value: picked, always: true, options: Object.entries(states).map(([value, label]) => ({ value, label, icon: stateIcons[value] })) },
              { name: 'client', label: 'Client', icon: <Users />, value: params.client,
                options: [{ value: '', label: 'All clients', icon: <Users /> }, ...(clients.data || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))] },
              { name: 'project', label: 'Project', icon: <FolderKanban />, value: params.project,
                options: [{ value: '', label: 'All projects', icon: <FolderKanban /> }, ...(projects.data || []).map((project) => ({ value: String(project.id), label: project.name, icon: <ColorDot color={project.client_color} /> }))] },
              { name: 'source', label: 'Source', icon: <Layers />, value: params.source,
                options: [{ value: '', label: 'All sources', icon: <Layers /> }, ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label, icon: <BrandIcon source={value} /> }))] },
              { name: 'due', label: 'Due date', icon: dueIcons[''], value: params.due,
                options: [{ value: '', label: 'Any due date', icon: dueIcons[''] }, ...Object.entries(dues).map(([value, label]) => ({ value, label, icon: dueIcons[value] }))] },
              { name: 'priority', label: 'Priority', icon: priorityIcons[''], value: params.priority,
                options: [{ value: '', label: 'Any priority', icon: priorityIcons[''] }, ...Object.entries(priorities).map(([value, label]) => ({ value, label, icon: priorityIcons[value] }))] },
              { name: 'assignee', label: 'Assignee', icon: <User />, value: params.assignee,
                options: [{ value: '', label: 'Anyone', icon: <User /> }, { value: 'none', label: 'Unassigned', icon: <UserX /> }, ...(params.assignee && params.assignee !== 'none' && !people.some((person) => person.name === params.assignee) ? [{ name: params.assignee }] : []).concat(people).map((person) => ({ value: person.name, label: person.name, icon: <User /> }))] },
              { name: 'sort', label: 'Sort by', icon: sortIcons[''], value: params.sort,
                options: [{ value: '', label: 'Usual order', icon: sortIcons[''] }, ...Object.entries(sorts).map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}`, icon: sortIcons[value] }))] }
            ]}
            toggles={[
              { name: 'unplanned', label: 'Unplanned only', icon: <CalendarOff />, checked: params.unplanned === 'true' },
              { name: 'focus', label: 'Focus only', icon: <Target />, checked: params.focus === 'true' },
              { name: 'stale', label: 'Stale only', icon: <Clock />, checked: params.stale === 'true' }
            ]} />
      </FilterBar>
      {params.stale === 'true' ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <SettingSelect name="stale_days" label="Stale after" value={String(staleDays)} options={staleOptions(staleDays)} />
          
        </div>
      ) : null}
      {/* What is snoozed goes last in the usual order. */}
      <TaskList tasks={params.sort ? tasks.data : [...tasks.data].sort((left, right) => Number(asleep(left)) - Number(asleep(right)))} links={links} empty={empty} />
    </TaskSelection>
  );
}
