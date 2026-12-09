import Link from 'next/link';
import { Plus } from 'lucide-react';
import { getApiData } from '../../lib/api.js';
import { clientColor, plural } from '../../lib/format.js';
import BizClients from '../../components/BizClients.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import { Button } from '../../components/ui/button.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../components/ui/table.js';

export const metadata = { title: 'Clients' };

export default async function ClientsPage() {
  const [{ data, error }, unlinked, biz] = await Promise.all([getApiData('/clients'), getApiData('/notes/unlinked'), getApiData('/biz/clients')]);
  if (error) return <Notice>{error}</Notice>;
  const waiting = unlinked.data || [];
  return (
    <>
      <PageHeading title="Clients" description="A client has a notes document or folder, a project can have its own, and one without falls back to its client's.">
        <Button asChild size="sm"><Link href="/clients/new"><Plus aria-hidden="true" /> Add client</Link></Button>
      </PageHeading>
      <Table>
        <TableHeader>
          <TableRow><TableHead>Client</TableHead><TableHead>Projects</TableHead><TableHead>Open</TableHead><TableHead>In progress</TableHead></TableRow>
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
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {biz.data?.connected ? <BizClients biz={biz.data} unlinked={data.filter((client) => !client.biz_client_id)} /> : null}
      {biz.error && biz.status !== 404 ? <p className="text-sm text-muted-foreground">Biz: {biz.error}</p> : null}
      {waiting.length ? (
        <section className="grid gap-3">
          <div className="section-heading">
            <h2>Notes not linked to a client yet</h2>
            <span className="section-note">In your notes folder, but no client uses them. Create a client from one, or choose it in an existing client&apos;s settings.</span>
          </div>
          <ul className="task-list">
            {waiting.map((item) => (
              <li key={item.path} className="task-row">
                <div className="min-w-0 flex-1">
                  <span className="task-title">{item.name}</span>
                  <div className="task-meta"><span className="font-mono">{item.path}</span><span>{item.kind === 'dir' ? 'folder' : 'document'}</span></div>
                </div>
                <div className="task-actions">
                  <Button asChild variant="outline" size="sm"><Link href={`/clients/new?name=${encodeURIComponent(item.name)}&notes=${encodeURIComponent(item.path)}`}><Plus aria-hidden="true" /> Create client</Link></Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
