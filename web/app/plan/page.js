import { Suspense } from 'react';
import Link from 'next/link';
import { getApiData, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { planningDay } from '../../lib/plan.js';
import { addDays, mondayOf } from '../../lib/schedule.js';
import CapacityBanner from '../../components/CapacityBanner.js';
import Notice from '../../components/Notice.js';
import { PageHeading } from '@seferdesign/ui';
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
  let date = named ? params.date : planningDay(new Date(), settings.data?.timezone || process.env.NEXT_PUBLIC_TIMEZONE || undefined);
  // A holiday or out-of-office day is a day off: the planner does not open on one (it can still be chosen).
  const off = kind === 'day' ? (await getApiData(`/calendar/days-off${query({ from: date, to: addDays(date, 14) })}`)).data?.days || {} : {};
  if (!named && off[date]) {
    const workdays = settings.data?.workdays || [1, 2, 3, 4, 5];
    const weekday = (day) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
    do date = addDays(date, 1); while (off[date] || !workdays.includes(weekday(date)));
  }
  const start = startOf(date);
  // Nothing is planned in the past: a day before today, or a week that is over.
  const past = (kind === 'week' ? addDays(start, 6) : start) < now;

  const [plans, calendars] = await Promise.all([early ?? plansOn(date), calendarsRequest]);
  if (plans.error) return <Notice>{plans.error}</Notice>;
  // The newest plan that has not been discarded.
  const current = plans.data.filter((plan) => plan.status !== 'discarded').sort((a, b) => b.id - a.id)[0];
  const plan = current ? await getApiData(`/plans/${current.id}`) : null;
  if (plan?.error) return <Notice>{plan.error}</Notice>;

  const recent = plan ? [] : (await getApiData('/plans/notes')).data?.notes || [];

  return (
    <>
      <PageHeading title="Plan" />
      <PlanNav kind={kind} date={date} today={now} holiday={off[date] || null} />
      {!calendars.error && !calendars.data.calendars.length ? (
        <Notice title="No Google calendar connected">
          Plans assume you’re free all day and can’t create events. <Link href="/connections/accounts/new/google" className="underline">Connect Google</Link>.
        </Notice>
      ) : null}
      {past ? null : <Suspense><CapacityBanner from={start} to={kind === 'week' ? addDays(start, 6) : start} {...(kind === 'week' ? { week: start } : { day: start })} /></Suspense>}
      {plan ? <PlanView key={`${plan.data.id}-${plan.data.revision}-${plan.data.status}`} initial={plan.data} past={plan.data.end_date < now} /> : <PlanStart kind={kind} date={start} past={past} claudeEnabled={settings.data?.use_claude !== false} defaultBy={settings.data?.plan_by || 'project'} recent={recent} />}
    </>
  );
}
