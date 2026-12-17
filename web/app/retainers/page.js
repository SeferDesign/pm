import Link from 'next/link';
import { getApiData } from '../../lib/api.js';
import { retainerSummary } from '../../lib/retainer.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import RetainerOverview from '../../components/RetainerOverview.js';

export const metadata = { title: 'Retainers' };

export default async function RetainersPage() {
  const { data, error } = await getApiData('/retainers');
  if (error) return <Notice>{error}</Notice>;
  const items = data.items || [];
  return (
    <>
      <PageHeading title="Retainers" description="Each client's hours used this period against what it pays for, the ones behind pace first." />
      {items.length ? (
        <>
          <p className="text-sm text-muted-foreground" data-testid="retainers-summary">{retainerSummary(items)}</p>
          <RetainerOverview items={items} />
        </>
      ) : <p className="text-sm text-muted-foreground">No client has a retainer yet. Set one in a client&apos;s form (<Link href="/clients" className="underline">Clients</Link>) and tie the client to a Biz client to read its time.</p>}
    </>
  );
}
