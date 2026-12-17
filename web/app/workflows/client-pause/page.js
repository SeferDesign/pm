import { getApiData } from '../../../lib/api.js';
import ClientPause, { ResumePanel } from '../../../components/ClientPause.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'Hand Off or Pause a Client' };

export default async function ClientPausePage({ searchParams }) {
  const params = await searchParams;
  const { data: clients, error } = await getApiData('/clients?status=all');
  if (error) return <Notice>{error}</Notice>;
  const chosen = clients.find((item) => item.slug === params.client);
  // A client that is already paused or handed off is resumed here rather than set up again.
  const open = chosen ? await getApiData(`/workflows/client-pause/${encodeURIComponent(chosen.slug)}?brief=true`) : null;
  return (
    <>
      <PageHeading title="Hand Off or Pause a Client"
        description="Going away, or handing a client to someone: decide what happens to each open task, leave a status note and an away message, and take the client out of planning until you are back." />
      {open?.data?.pause ? <ResumePanel client={chosen} pause={open.data.pause} /> : <ClientPause clients={clients} initialClient={chosen?.slug ?? ''} />}
    </>
  );
}
