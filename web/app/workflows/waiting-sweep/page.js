import { getApiData, query } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import { PageHeading } from '@seferdesign/ui';
import WaitingSweep from '../../../components/WaitingSweep.js';

export const metadata = { title: 'Follow-ups' };

export default async function WaitingSweepPage() {
  const { data, error } = await getApiData(`/tasks${query({ hold: 'waiting', limit: 500 })}`);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Follow-ups" />
      <WaitingSweep tasks={data} />
    </>
  );
}
