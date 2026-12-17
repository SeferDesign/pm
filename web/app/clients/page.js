import { Suspense } from 'react';
import Link from 'next/link';
import { Plus, Rocket } from 'lucide-react';
import { getApiData } from '../../lib/api.js';
import { clientColor, plural } from '../../lib/format.js';
import BizClients from '../../components/BizClients.js';
import ClientRetainer from '../../components/ClientRetainer.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Button } from '../../components/ui/button.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';

export const metadata = { title: 'Clients' };

export default async function ClientsPage() {
  // Biz is read for the retainers (two reads a client), so the list draws first and each retainer fills in when they arrive.
  const retainers = getApiData('/retainers');
  const [{ data, error }, biz] = await Promise.all([getApiData('/clients'), getApiData('/biz/clients')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Clients" description="Each client has its projects, retainer and notes.">
        <Button asChild size="sm" variant="outline"><Link href="/workflows/onboarding"><Rocket aria-hidden="true" /> Onboard Client</Link></Button>
        <Button asChild size="sm"><Link href="/clients/new"><Plus aria-hidden="true" /> Add Client</Link></Button>
      </PageHeading>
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
      {biz.data?.connected ? <BizClients biz={biz.data} unlinked={data.filter((client) => !client.biz_client_id)} /> : null}
      {biz.error && biz.status !== 404 ? <p className="text-sm text-muted-foreground">Biz: {biz.error}</p> : null}
    </>
  );
}
