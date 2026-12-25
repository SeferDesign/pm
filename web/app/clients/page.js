import { getApiData, query } from '../../lib/api.js';
import BizClients from '../../components/BizClients.js';
import ClientCard from '../../components/ClientCard.js';
import ClientListActions from '../../components/ClientListActions.js';
import Notice from '../../components/Notice.js';
import AddClient from '../../components/AddClient.js';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Clients' };

const statuses = { active: 'Active', paused: 'Paused', done: 'Done', all: 'All' };

export default async function ClientsPage({ searchParams }) {
  const params = await searchParams;
  const status = Object.hasOwn(statuses, params.status) ? params.status : 'active';
  // Biz is read for the retainers (two reads a client), so the list draws first and each retainer fills in when they arrive.
  const retainers = getApiData('/retainers');
  // Biz's clients are matched with every client that is not done, whichever status the list shows.
  const [{ data, error }, biz, pickable, { data: session }, { data: everyone }] = await Promise.all([getApiData(`/clients${query({ status })}`), getApiData('/biz/clients'), getApiData('/clients'), getApiData('/session'), getApiData('/clients?status=all')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Clients">
        <ClientListActions status={status} />
        <AddClient key={params.add ? 'asked' : 'list'} initiallyOpen={Boolean(params.add)} initialName={params.name || ''} sources={session?.sources || {}} clients={everyone || []} />
      </PageHeading>
      {data.length ? <ul className="task-list max-w-3xl">{data.map((client) => <ClientCard key={client.id} client={client} retainers={retainers} />)}</ul> : null}
      {data.length ? null : <p className="text-sm text-muted-foreground">No {status === 'all' ? '' : `${status} `}clients.</p>}
      {biz.data?.connected ? <BizClients biz={biz.data} unlinked={(pickable.data || []).filter((client) => !client.biz_client_id)} /> : null}
      {biz.error && biz.status !== 404 ? <p className="text-sm text-muted-foreground">Biz: {biz.error}</p> : null}
    </>
  );
}
