import { Suspense } from 'react';
import Link from 'next/link';
import { CircleCheck, CircleDot, CirclePause, Layers, Plus, Rocket } from 'lucide-react';
import { getApiData, query } from '../../lib/api.js';
import { clientColor, plural } from '../../lib/format.js';
import BizClients from '../../components/BizClients.js';
import ClientRetainer from '../../components/ClientRetainer.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Button } from '../../components/ui/button.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';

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
      <Table>
        <TableHeader>
          <TableRow><TableHead>Client</TableHead><TableHead>Projects</TableHead><TableHead>Open</TableHead><TableHead>In progress</TableHead><TableHead>Retainer</TableHead></TableRow>
        </TableHeader>
        <TableBody>
          {data.map((client) => (
            <TableRow key={client.id}>
              <TableCell>
                <Link href={`/clients/${client.slug}`} className="inline-flex items-center gap-2 font-medium hover:underline">
                  <span className="client-dot" style={{ backgroundColor: clientColor(client) }} />{client.name}
                  {client.status !== 'active' ? <span className="text-sm font-normal capitalize text-muted-foreground"> · {client.status}</span> : null}
                </Link>
              </TableCell>
              <TableCell>{plural(Number(client.project_count), 'project')}</TableCell>
              <TableCell className="tabular-nums">{client.open_count}</TableCell>
              <TableCell className="tabular-nums">{client.active_count}</TableCell>
              <TableCell>
                {client.retainer_hours ? (
                  <Suspense fallback={<span className="text-sm text-muted-foreground">Reading Biz…</span>}><ClientRetainer retainers={retainers} slug={client.slug} /></Suspense>
                ) : <span className="text-muted-foreground" aria-label="No retainer">–</span>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {data.length ? null : <p className="text-sm text-muted-foreground">No {status === 'all' ? '' : `${status} `}clients.</p>}
      {biz.data?.connected ? <BizClients biz={biz.data} unlinked={(pickable.data || []).filter((client) => !client.biz_client_id)} /> : null}
      {biz.error && biz.status !== 404 ? <p className="text-sm text-muted-foreground">Biz: {biz.error}</p> : null}
    </>
  );
}
