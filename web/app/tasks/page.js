import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { plural, taskSourceLabels } from '../../lib/format.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';

export const metadata = { title: 'Tasks' };

const states = { open: 'Open', active: 'In progress', done: 'Done', all: 'All' };

export default async function TasksPage({ searchParams }) {
  const params = await searchParams;
  const filters = { client: params.client, source: params.source, state: params.state || 'open', focus: params.focus, q: params.q, limit: 500 };
  const [tasks, clients, links] = await Promise.all([getApiData(`/tasks${query(filters)}`), getApiData('/clients'), getLinks()]);
  if (tasks.error) return <Notice>{tasks.error}</Notice>;

  return (
    <>
      <PageHeading title="Tasks" description={`${plural(tasks.data.length, 'task')} from GitHub, ClickUp and Linear.`}>
        <NewTaskDialog />
      </PageHeading>
      <form className="filter-row" action="/tasks">
        <Input name="q" defaultValue={params.q || ''} placeholder="Search…" className="w-56" aria-label="Search" />
        <select name="client" defaultValue={params.client || ''} className="form-select w-44" aria-label="Client">
          <option value="">All clients</option>
          {(clients.data || []).map((client) => <option key={client.id} value={client.slug}>{client.name}</option>)}
        </select>
        <select name="source" defaultValue={params.source || ''} className="form-select w-36" aria-label="Source">
          <option value="">All sources</option>
          {Object.entries(taskSourceLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select name="state" defaultValue={filters.state} className="form-select w-36" aria-label="State">
          {Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="focus" value="true" defaultChecked={params.focus === 'true'} /> Focus only</label>
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/tasks" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      <TaskList tasks={tasks.data} links={links} empty="No tasks match." />
    </>
  );
}
