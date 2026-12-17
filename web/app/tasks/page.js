import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { ArrowDownAZ, ArrowUpDown, CalendarCheck, CalendarClock, CalendarOff, CalendarRange, CalendarX2, CircleCheck, CircleDot, CircleX, Circle, Clock, Eye, FolderKanban, Hourglass, Layers, Moon, SignalHigh, SignalLow, SignalMedium, Siren, SignalZero, User, UserX, Users } from 'lucide-react';
import { plural, sourceLabels, today } from '../../lib/format.js';
import BrandIcon from '../../components/BrandIcon.js';
import { SelectButton, TaskSelection } from '../../components/BulkBar.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import SavedViews from '../../components/SavedViews.js';
import { ColorDot } from '../../components/RichSelect.js';
import SettingSelect from '../../components/SettingSelect.js';
import TaskList from '../../components/TaskList.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';

export const metadata = { title: 'Tasks' };

// `done` is every finished task; completed and not planned (closed without doing it) split it.
const states = { open: 'Open', active: 'In progress', waiting: 'Waiting', snoozed: 'Snoozed', in_review: 'In review', done: 'Closed', completed: 'Completed', not_planned: 'Not planned', all: 'All' };
const stateIcons = { open: <Circle />, waiting: <Hourglass className="text-amber-500" />, snoozed: <Moon className="text-sky-500" />, in_review: <Eye className="text-sky-500" />, active: <CircleDot className="text-amber-500" />, done: <CircleCheck className="text-emerald-500" />, completed: <CircleCheck className="text-emerald-500" />, not_planned: <CircleX className="text-muted-foreground" />, all: <Layers /> };

const dues = { overdue: 'Overdue', today: 'Due today', week: 'Due this week', none: 'No due date' };
const dueIcons = { '': <CalendarClock />, overdue: <CalendarX2 className="text-red-500" />, today: <CalendarCheck />, week: <CalendarRange />, none: <CalendarOff /> };
const priorities = { urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', none: 'No priority' };
const priorityIcons = { '': <SignalHigh />, urgent: <Siren className="text-red-500" />, high: <SignalHigh className="text-amber-500" />, medium: <SignalMedium />, low: <SignalLow />, none: <SignalZero className="text-muted-foreground" /> };
/** `sort` replaces the usual order (in progress and focus first, then soonest due). */
const sorts = { due: 'Due date', updated: 'Last updated', priority: 'Priority', title: 'Title' };
const sortIcons = { '': <ArrowUpDown />, due: <CalendarClock />, updated: <Clock />, priority: <SignalHigh />, title: <ArrowDownAZ /> };

/** What a filter says in a saved view: set filters only, the page's own defaults left out. */
const viewFilters = (values) => Object.fromEntries(Object.entries(values).filter(([key, value]) => value && value !== 'false' && !(key === 'state' && value === 'open')));

/** The choices for how long makes a task stale, with the current one in the list whatever it is. */
const staleOptions = (current) => Object.fromEntries([...new Set([7, 14, 30, 60, 90, 180, 365, current])].sort((a, b) => a - b).map((days) => [String(days), days === 1 ? '1 day' : `${days} days`]));

export default async function TasksPage({ searchParams }) {
  const asked = await searchParams;
  const [clients, projects, assignees, preferences, links, settings] = await Promise.all([getApiData('/clients'), getApiData('/projects'), getApiData('/tasks/assignees'), getApiData('/preferences'), getLinks(), getApiData('/settings')]);
  // A saved view stands in for the page's own filters (its link is just /tasks?view=…); changing a filter leaves it.
  const views = preferences.data?.saved_views ?? [];
  const view = asked.view ? views.find((item) => item.id === asked.view) : null;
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
    ? 'No tasks match these filters. Clear them to see every open task.'
    : <>No open tasks yet. Connect GitHub, ClickUp, Linear, Jira or Bitbucket under <Link href="/connections/accounts" className="underline underline-offset-4">Accounts</Link> and pm brings in the ones assigned to you, or add one here.</>;

  return (
    <TaskSelection tasks={tasks.data}>
      <PageHeading title="Tasks" description={`${plural(tasks.data.length, 'task')} from GitHub, ClickUp, Linear, Jira and Bitbucket.`}>
        {picked === 'waiting' ? <Button asChild size="sm" variant="outline"><Link href="/workflows/waiting-sweep"><Hourglass aria-hidden="true" /> Sweep follow-ups</Link></Button> : null}
        <NewTaskDialog />
      </PageHeading>
      <SavedViews views={views} activeId={view?.id} filters={current} />
      {/* Select is at the left of the filter row and everything else at the right (on a phone the filters wrap under it). */}
      <form key={JSON.stringify(current)} className="filter-row items-start justify-between" action="/tasks">
        <SelectButton />
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-4 gap-y-3 sm:flex-1 sm:basis-0 sm:justify-end">
          <Input name="q" defaultValue={params.q || ''} placeholder="Search…" className="w-full sm:w-56" aria-label="Search" />
          <FilterSelect name="client" compactValue="" defaultValue={params.client || ''} className="w-[calc(50%-0.5rem)] sm:w-48" aria-label="Client"
            options={[{ value: '', label: 'All clients', icon: <Users /> }, ...(clients.data || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))]} />
          <FilterSelect name="project" compactValue="" defaultValue={params.project || ''} className="w-[calc(50%-0.5rem)] sm:w-48" aria-label="Project"
            options={[{ value: '', label: 'All projects', icon: <FolderKanban /> }, ...(projects.data || []).map((project) => ({ value: String(project.id), label: project.name, icon: <ColorDot color={project.client_color} /> }))]} />
          <FilterSelect name="source" compactValue="" defaultValue={params.source || ''} className="w-[calc(50%-0.5rem)] sm:w-40" aria-label="Source"
            options={[{ value: '', label: 'All sources', icon: <Layers /> }, ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label, icon: <BrandIcon source={value} /> }))]} />
          <FilterSelect name="state" defaultValue={picked} className="w-[calc(50%-0.5rem)] sm:w-48" aria-label="State"
            options={Object.entries(states).map(([value, label]) => ({ value, label, icon: stateIcons[value] }))} />
          <FilterSelect name="due" compactValue="" defaultValue={params.due || ''} className="w-[calc(50%-0.5rem)] sm:w-44" aria-label="Due"
            options={[{ value: '', label: 'Any due date', icon: dueIcons[''] }, ...Object.entries(dues).map(([value, label]) => ({ value, label, icon: dueIcons[value] }))]} />
          <FilterSelect name="priority" compactValue="" defaultValue={params.priority || ''} className="w-[calc(50%-0.5rem)] sm:w-44" aria-label="Priority"
            options={[{ value: '', label: 'Any priority', icon: priorityIcons[''] }, ...Object.entries(priorities).map(([value, label]) => ({ value, label, icon: priorityIcons[value] }))]} />
          <FilterSelect name="assignee" compactValue="" defaultValue={params.assignee || ''} className="w-[calc(50%-0.5rem)] sm:w-44" aria-label="Assignee"
            options={[{ value: '', label: 'Anyone', icon: <User /> }, { value: 'none', label: 'Unassigned', icon: <UserX /> }, ...(params.assignee && params.assignee !== 'none' && !people.some((person) => person.name === params.assignee) ? [{ name: params.assignee }] : []).concat(people).map((person) => ({ value: person.name, label: person.name, icon: <User /> }))]} />
          <FilterSelect name="sort" compactValue="" defaultValue={params.sort || ''} className="w-[calc(50%-0.5rem)] sm:w-44" aria-label="Sort by"
            options={[{ value: '', label: 'Usual order', icon: sortIcons[''] }, ...Object.entries(sorts).map(([value, label]) => ({ value, label: `By ${label.toLowerCase()}`, icon: sortIcons[value] }))]} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="unplanned" value="true" defaultChecked={params.unplanned === 'true'} /> Unplanned only</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="focus" value="true" defaultChecked={params.focus === 'true'} /> Focus only</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="stale" value="true" defaultChecked={params.stale === 'true'} /> Stale only</label>
          <Button type="submit" variant="outline" size="sm">Filter</Button>
          <Link href="/tasks" className="text-sm text-muted-foreground hover:underline">Clear</Link>
        </div>
      </form>
      {params.stale === 'true' ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <SettingSelect name="stale_days" label="Stale after" value={String(staleDays)} options={staleOptions(staleDays)} />
          <span>Open tasks nobody has touched for that long, the stalest first. A task you focused, planned, started or put an agent on lately is not stale.</span>
        </div>
      ) : null}
      <TaskList tasks={tasks.data} links={links} empty={empty} />
    </TaskSelection>
  );
}
