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
      <PageHeading title="Sweep Follow-ups" description="Go through what you are waiting on whose follow-up day has come, one at a time: nudge them with a chaser the AI drafts, snooze it, resolve it or drop it." />
      <WaitingSweep tasks={data} />
    </>
  );
}
