import { getApiData, query } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import WaitingSweep from '../../../components/WaitingSweep.js';

export const metadata = { title: 'Sweep Follow-ups' };

export default async function WaitingSweepPage() {
  const { data, error } = await getApiData(`/tasks${query({ hold: 'waiting', limit: 500 })}`);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Sweep Follow-ups" description="Nudge, snooze, resolve or drop each follow-up that’s due." />
      <WaitingSweep tasks={data} />
    </>
  );
}
