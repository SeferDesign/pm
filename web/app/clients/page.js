import Link from 'next/link';
import { CircleCheck, CircleDot, CirclePause, Layers, Plus, Rocket } from 'lucide-react';
import { getApiData, query } from '../../lib/api.js';
import BizClients from '../../components/BizClients.js';
import ClientCard from '../../components/ClientCard.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Button } from '../../components/ui/button.js';

export const metadata = { title: 'Clients' };

const statuses = { active: 'Active', paused: 'Paused', done: 'Done', all: 'All' };
const statusIcons = { active: <CircleDot className="text-amber-500" />, paused: <CirclePause className="text-muted-foreground" />, done: <CircleCheck className="text-emerald-500" />, all: <Layers /> };

export default async function ClientsPage({ searchParams }) {
  const params = await searchParams;
  const status = Object.hasOwn(statuses, params.status) ? params.status : 'active';
  // Biz is read for the retainers (two reads a client), so the list draws first and each retainer fills in when they arrive.
  const retainers = getApiData('/retainers');
  // Biz's clients are matched with every client that is not done, whichever status the list shows.
  const [{ data, error }, biz, pickable] = await Promise.all([getApiData(`/clients${query({ status })}`), getApiData('/biz/clients'), getApiData('/clients')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Clients" description="Each client has its projects, retainer and notes.">
        <Button asChild size="sm" variant="outline"><Link href="/workflows/client-pause"><CirclePause aria-hidden="true" /> Hand Off or Pause</Link></Button>
        <Button asChild size="sm" variant="outline"><Link href="/workflows/onboarding"><Rocket aria-hidden="true" /> Onboard Client</Link></Button>
        <Button asChild size="sm"><Link href="/clients/new"><Plus aria-hidden="true" /> Add Client</Link></Button>
      </PageHeading>
      <form className="filter-row" action="/clients">
        <FilterSelect name="status" defaultValue={status} className="w-40" aria-label="Status"
          options={Object.entries(statuses).map(([value, label]) => ({ value, label, icon: statusIcons[value] }))} />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/clients" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] gap-4">
        {data.map((client) => <ClientCard key={client.id} client={client} retainers={retainers} />)}
      </div>
      {data.length ? null : <p className="text-sm text-muted-foreground">No {status === 'all' ? '' : `${status} `}clients.</p>}
      {biz.data?.connected ? <BizClients biz={biz.data} unlinked={(pickable.data || []).filter((client) => !client.biz_client_id)} /> : null}
      {biz.error && biz.status !== 404 ? <p className="text-sm text-muted-foreground">Biz: {biz.error}</p> : null}
    </>
  );
}
