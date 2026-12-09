import Link from 'next/link';
import { getApiData, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { mondayOf } from '../../lib/schedule.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import PlanNav from '../../components/PlanNav.js';
import PlanStart from '../../components/PlanStart.js';
import PlanView from '../../components/PlanView.js';

export const metadata = { title: 'Plan' };

export default async function PlanPage({ searchParams }) {
  const params = await searchParams;
  const kind = params.kind === 'week' ? 'week' : 'day';
  const now = today();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.date || '') ? params.date : now;
  const start = kind === 'week' ? mondayOf(date) : date;

  const [plans, settings, calendars] = await Promise.all([getApiData(`/plans${query({ date: start, kind })}`), getApiData('/planning/settings'), getApiData('/calendars')]);
  if (plans.error) return <Notice>{plans.error}</Notice>;
  // The newest plan that has not been discarded.
  const current = plans.data.filter((plan) => plan.status !== 'discarded').sort((a, b) => b.id - a.id)[0];
  const plan = current ? await getApiData(`/plans/${current.id}`) : null;
  if (plan?.error) return <Notice>{plan.error}</Notice>;

  return (
    <>
      <PageHeading title="Plan" description="Your calendars and your late, in-progress and upcoming tasks, turned into an agenda you approve before it touches your calendar." />
      <PlanNav kind={kind} date={date} today={now} />
      {!calendars.error && !calendars.data.calendars.length ? (
        <Notice title="No Google calendar connected">
          Plans work without one (they then assume you are free all day), but they cannot see your meetings or create events. <Link href="/accounts" className="underline">Connect Google</Link>.
        </Notice>
      ) : null}
      {plan ? <PlanView key={`${plan.data.id}-${plan.data.revision}-${plan.data.status}`} initial={plan.data} /> : <PlanStart kind={kind} date={start} claudeEnabled={settings.data?.use_claude !== false} defaultBy={settings.data?.plan_by || 'project'} />}
    </>
  );
}
