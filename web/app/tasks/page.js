import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { CircleCheck, CircleDot, CircleX, Circle, Eye, Hourglass, Layers, Moon, Users } from 'lucide-react';
import { plural, sourceLabels } from '../../lib/format.js';
import BrandIcon from '../../components/BrandIcon.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import { ColorDot } from '../../components/RichSelect.js';
import SettingSelect from '../../components/SettingSelect.js';
import TaskList from '../../components/TaskList.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';

export const metadata = { title: 'Tasks' };

// `done` is every finished task; completed and not planned (closed without doing it) split it.
const states = { open: 'Open', active: 'In progress', waiting: 'Waiting', snoozed: 'Snoozed', in_review: 'In review', done: 'Closed', completed: 'Completed', not_planned: 'Not planned', all: 'All' };
const stateIcons = { open: <Circle />, waiting: <Hourglass className="text-amber-500" />, snoozed: <Moon className="text-sky-500" />, in_review: <Eye className="text-sky-500" />, active: <CircleDot className="text-amber-500" />, done: <CircleCheck className="text-emerald-500" />, completed: <CircleCheck className="text-emerald-500" />, not_planned: <CircleX className="text-muted-foreground" />, all: <Layers /> };

/** The choices for how long makes a task stale, with the current one in the list whatever it is. */
const staleOptions = (current) => Object.fromEntries([...new Set([7, 14, 30, 60, 90, 180, 365, current])].sort((a, b) => a - b).map((days) => [String(days), days === 1 ? '1 day' : `${days} days`]));

export default async function TasksPage({ searchParams }) {
  const params = await searchParams;
  const picked = params.state || 'open';
  // Waiting and In review are marks on open tasks, so they ask for the open ones that carry the mark.
  const held = ['waiting', 'snoozed', 'in_review'].includes(picked) ? picked : undefined;
  const filters = { client: params.client, source: params.source, state: held ? 'open' : picked, hold: held, focus: params.focus, stale: params.stale, q: params.q, limit: 500 };
  const [tasks, clients, links, settings] = await Promise.all([getApiData(`/tasks${query(filters)}`), getApiData('/clients'), getLinks(), getApiData('/settings')]);
  const staleDays = settings.data?.stale_days ?? 30;
  if (tasks.error) return <Notice>{tasks.error}</Notice>;
  const filtered = Boolean(params.q || params.client || params.source || params.focus || params.stale || (params.state && params.state !== 'open'));
  const empty = filtered
    ? 'No tasks match these filters. Clear them to see every open task.'
    : <>No open tasks yet. Connect GitHub, ClickUp, Linear, Jira or Bitbucket under <Link href="/connections/accounts" className="underline underline-offset-4">Accounts</Link> and pm brings in the ones assigned to you, or add one here.</>;

  return (
    <>
      <PageHeading title="Tasks" description={`${plural(tasks.data.length, 'task')} from GitHub, ClickUp, Linear, Jira and Bitbucket.`}>
        <NewTaskDialog />
      </PageHeading>
      <form className="filter-row" action="/tasks">
        <Input name="q" defaultValue={params.q || ''} placeholder="Search…" className="w-56" aria-label="Search" />
        <FilterSelect name="client" defaultValue={params.client || ''} className="w-48" aria-label="Client"
          options={[{ value: '', label: 'All clients', icon: <Users /> }, ...(clients.data || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))]} />
        <FilterSelect name="source" defaultValue={params.source || ''} className="w-40" aria-label="Source"
          options={[{ value: '', label: 'All sources', icon: <Layers /> }, ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label, icon: <BrandIcon source={value} /> }))]} />
        <FilterSelect name="state" defaultValue={picked} className="w-48" aria-label="State"
          options={Object.entries(states).map(([value, label]) => ({ value, label, icon: stateIcons[value] }))} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="focus" value="true" defaultChecked={params.focus === 'true'} /> Focus only</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="stale" value="true" defaultChecked={params.stale === 'true'} /> Stale only</label>
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/tasks" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      {params.stale === 'true' ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <SettingSelect name="stale_days" label="Stale after" value={String(staleDays)} options={staleOptions(staleDays)} />
          <span>Open tasks nobody has touched for that long, the stalest first. A task you focused, planned, started or put an agent on lately is not stale.</span>
        </div>
      ) : null}
      <TaskList tasks={tasks.data} links={links} empty={empty} />
    </>
  );
}
