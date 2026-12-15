import { Suspense } from 'react';
import Link from 'next/link';
import { getApiData, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { planningDay } from '../../lib/plan.js';
import { addDays, mondayOf } from '../../lib/schedule.js';
import CapacityBanner from '../../components/CapacityBanner.js';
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
  // The calendars, the settings and (when the address names the day) the plans do not wait for one another. Without a day, the settings
  // say which one the planner opens on, and the plans follow them.
  const calendarsRequest = getApiData('/calendars');
  const settingsRequest = getApiData('/planning/settings');
  const startOf = (day) => (kind === 'week' ? mondayOf(day) : day);
  const plansOn = (day) => getApiData(`/plans${query({ date: startOf(day), kind })}`);
  const named = /^\d{4}-\d{2}-\d{2}$/.test(params.date || '');
  const early = named ? plansOn(params.date) : null;
  const settings = await settingsRequest;
  // Without a chosen day the planner opens on today, or on tomorrow once it is 2pm where you plan.
  const date = named ? params.date : planningDay(new Date(), settings.data?.timezone || process.env.NEXT_PUBLIC_TIMEZONE || undefined);
  const start = startOf(date);
  // Nothing is planned in the past: a day before today, or a week that is over.
  const past = (kind === 'week' ? addDays(start, 6) : start) < now;

  const [plans, calendars] = await Promise.all([early ?? plansOn(date), calendarsRequest]);
  if (plans.error) return <Notice>{plans.error}</Notice>;
  // The newest plan that has not been discarded.
  const current = plans.data.filter((plan) => plan.status !== 'discarded').sort((a, b) => b.id - a.id)[0];
  const plan = current ? await getApiData(`/plans/${current.id}`) : null;
  if (plan?.error) return <Notice>{plan.error}</Notice>;

  return (
    <>
      <PageHeading title="Plan" description="Your tasks, planned around your calendar." />
      <PlanNav kind={kind} date={date} today={now} />
      {!calendars.error && !calendars.data.calendars.length ? (
        <Notice title="No Google calendar connected">
          Plans assume you are free all day and cannot create events. <Link href="/connections/accounts" className="underline">Connect Google</Link>.
        </Notice>
      ) : null}
      {past ? null : <Suspense><CapacityBanner from={start} to={kind === 'week' ? addDays(start, 6) : start} {...(kind === 'week' ? { week: start } : { day: start })} /></Suspense>}
      {plan ? <PlanView key={`${plan.data.id}-${plan.data.revision}-${plan.data.status}`} initial={plan.data} past={plan.data.end_date < now} /> : <PlanStart kind={kind} date={start} past={past} claudeEnabled={settings.data?.use_claude !== false} defaultBy={settings.data?.plan_by || 'project'} />}
    </>
  );
}
