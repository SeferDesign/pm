import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { CircleCheck, CircleDot, CircleX, Circle, Eye, Hourglass, Layers, Users } from 'lucide-react';
import { plural, taskSourceLabels } from '../../lib/format.js';
import BrandIcon from '../../components/BrandIcon.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import { ColorDot } from '../../components/RichSelect.js';
import TaskList from '../../components/TaskList.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';

export const metadata = { title: 'Tasks' };

// `done` is every finished task; completed and not planned (closed without doing it) split it.
const states = { open: 'Open', active: 'In progress', waiting: 'Waiting', in_review: 'In review', done: 'Closed', completed: 'Completed', not_planned: 'Not planned', all: 'All' };
const stateIcons = { open: <Circle />, waiting: <Hourglass className="text-amber-500" />, in_review: <Eye className="text-sky-500" />, active: <CircleDot className="text-amber-500" />, done: <CircleCheck className="text-emerald-500" />, completed: <CircleCheck className="text-emerald-500" />, not_planned: <CircleX className="text-muted-foreground" />, all: <Layers /> };

export default async function TasksPage({ searchParams }) {
  const params = await searchParams;
  const picked = params.state || 'open';
  // Waiting and In review are marks on open tasks, so they ask for the open ones that carry the mark.
  const held = ['waiting', 'in_review'].includes(picked) ? picked : undefined;
  const filters = { client: params.client, source: params.source, state: held ? 'open' : picked, hold: held, focus: params.focus, q: params.q, limit: 500 };
  const [tasks, clients, links] = await Promise.all([getApiData(`/tasks${query(filters)}`), getApiData('/clients'), getLinks()]);
  if (tasks.error) return <Notice>{tasks.error}</Notice>;
  const filtered = Boolean(params.q || params.client || params.source || params.focus || (params.state && params.state !== 'open'));
  const empty = filtered
    ? 'No tasks match these filters. Clear them to see every open task.'
    : <>No open tasks yet. Connect GitHub, ClickUp, Linear or Jira under <Link href="/accounts" className="underline underline-offset-4">Accounts</Link> and pm brings in the ones assigned to you, or add one here.</>;

  return (
    <>
      <PageHeading title="Tasks" description={`${plural(tasks.data.length, 'task')} from GitHub, ClickUp, Linear and Jira.`}>
        <NewTaskDialog />
      </PageHeading>
      <form className="filter-row" action="/tasks">
        <Input name="q" defaultValue={params.q || ''} placeholder="Search…" className="w-56" aria-label="Search" />
        <FilterSelect name="client" defaultValue={params.client || ''} className="w-48" aria-label="Client"
          options={[{ value: '', label: 'All clients', icon: <Users /> }, ...(clients.data || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))]} />
        <FilterSelect name="source" defaultValue={params.source || ''} className="w-40" aria-label="Source"
          options={[{ value: '', label: 'All sources', icon: <Layers /> }, ...Object.entries(taskSourceLabels).map(([value, label]) => ({ value, label, icon: <BrandIcon source={value} /> }))]} />
        <FilterSelect name="state" defaultValue={picked} className="w-48" aria-label="State"
          options={Object.entries(states).map(([value, label]) => ({ value, label, icon: stateIcons[value] }))} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="focus" value="true" defaultChecked={params.focus === 'true'} /> Focus only</label>
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/tasks" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      <TaskList tasks={tasks.data} links={links} empty={empty} />
    </>
  );
}
