import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { getApiData, getLinks, query } from '../lib/api.js';
import { dayAgenda } from '../lib/agenda.js';
import { combinedRows, freeSpans, isPlanned } from '../lib/combined.js';
import { lateBefore, nowLocal, today } from '../lib/format.js';
import { awaitsScheduledRun, contextLine, hasFeaturedTask, pickNextTask } from '../lib/next-task.js';
import { pageTitle, pageTitleDate } from '../lib/plan.js';
import { addDays, bucketLabels, scheduledDay } from '../lib/schedule.js';
import Agenda from '../components/Agenda.js';
import CombinedDay from '../components/CombinedDay.js';
import Notice from '../components/Notice.js';
import NewTaskDialog from '../components/NewTaskDialog.js';
import CapacityBanner from '../components/CapacityBanner.js';
import CollapsibleSection from '../components/CollapsibleSection.js';
import DaySection from '../components/DaySections.js';
import NextTaskCard from '../components/NextTaskCard.js';
import NextUp from '../components/NextUp.js';
import DayLoad from '../components/DayLoad.js';
import DayNav from '../components/DayNav.js';
import DayBoard from '../components/DayBoard.js';
import TodayViews from '../components/TodayViews.js';
import { viewCookie } from '../lib/today-view.js';
import EndOfDay from '../components/EndOfDay.js';
import { PageHeading } from '@seferdesign/ui';
import TaskList from '../components/TaskList.js';
import WorkingLine from '../components/WorkingLine.js';

export const metadata = { title: 'Today' };

/** A day from the address (?day=2026-12-14), or null for anything that is not a real day. Today is the page with no day: it is never remembered. */
const dayOf = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') && addDays(value, 0) === value ? value : null);

/**
 * The day's newest plan that is not discarded: where it puts each task (`times`, by task id, "2026-12-14T09:30"; none on an older
 * server) and, when `whole`, the plan itself with its blocks (null when there is none). A day that is over has no plan to show.
 */
async function dayPlan(day, whole) {
  const { data: listing } = await getApiData(`/plans${query({ date: day, kind: 'day' })}`);
  const newest = (listing || []).filter((plan) => plan.status !== 'discarded').sort((left, right) => right.id - left.id)[0];
  const plan = newest && whole ? (await getApiData(`/plans/${newest.id}`)).data || null : null;
  return { times: newest?.task_times || {}, plan };
}

/**
 * The list under the heading: the day's tasks and calendar events by the clock, beside the plan's blocks when the day has a plan (see
 * `combinedRows`), then tomorrow (on today), what was finished (a past day) and what is waiting. `calendar` is the pending read of the events
 * (`{ events, problems }`); without it (`loading`) the tasks are listed without them, as the page's first paint, and this is drawn again with
 * the events when they arrive.
 */
async function Listing({ day, now, open, held, finished, links, plan = null, showFreeTime = false, calendar = null, loading = false, carded = null, quiet = false }) {
  const { events, problems, times } = calendar ? await calendar : { events: [], problems: [], times: {} };
  const isToday = day === now;
  const tomorrow = addDays(now, 1);
  // Until 6am yesterday is not late yet: its tasks are still listed with today's.
  const late = lateBefore();
  const onDay = (forDay) => open.filter((task) => scheduledDay(task) === forDay || (forDay === now && scheduledDay(task) >= late && scheduledDay(task) < now));
  const agenda = (forDay, tasks) => dayAgenda({ day: forDay, today: late, tasks, events: events.filter((event) => event.days.includes(forDay)), times });
  // The task in the card above the list is not listed again below it.
  const listed = (tasks) => tasks.filter((task) => task.id !== carded);

  const lunch = plan?.days?.find((entry) => entry.day === day)?.lunch || null;
  // Free time: what the working day has left, on today from now on (rounded up to five minutes).
  const nowMinutes = Number(nowLocal().slice(11, 13)) * 60 + Number(nowLocal().slice(14, 16));
  const free = plan && showFreeTime && !loading ? freeSpans({
    day, workStart: plan.settings?.work_start || '09:00', workEnd: plan.settings?.work_end || '17:00', events, blocks: plan.blocks, lunch,
    after: isToday ? Math.ceil(nowMinutes / 5) * 5 : 0
  }) : [];
  const rows = combinedRows({
    day, today: late, events,
    tasks: listed(open.filter((task) => scheduledDay(task) === day || (isToday && scheduledDay(task) && scheduledDay(task) < now))).sort((left, right) => scheduledDay(left).localeCompare(scheduledDay(right))),
    blocks: plan?.blocks,
    lunch,
    free
  });
  const overdue = isToday ? listed(open.filter((task) => scheduledDay(task) && scheduledDay(task) < late)) : [];
  // Tomorrow starts folded, and is listed even with nothing on it, so a task can be dragged there.
  const next = isToday ? agenda(tomorrow, listed(onDay(tomorrow))) : [];
  const empty = !loading && !rows.length && !next.length && !carded && !held.length && !finished.length;
  return (
    <>
      {loading ? <p className="text-sm text-muted-foreground" role="status">Reading your calendar…</p> : null}
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {empty ? (
        <p className="text-sm text-muted-foreground">Nothing due.</p>
      ) : null}
      {/* A planned day has its meetings in the plan's column. With a card above, or nothing to feature, this line is for meetings only. */}
      {isToday && !loading && !plan ? (
        <NextUp day={now} events={events.filter((event) => !event.all_day && event.days.includes(now))}
          task={carded || quiet ? null : agenda(now, [...overdue, ...onDay(now)]).find((row) => row.kind === 'task' && !awaitsScheduledRun(row.task))?.task ?? null} />
      ) : null}
      {rows.length ? (
        <DaySection header={false} day={day >= now ? day : null}>
          <CombinedDay rows={rows} day={day} late={late < day ? late : day} links={links} overdue={overdue} planned={Boolean(plan)} />
        </DaySection>
      ) : null}
      {isToday && !empty ? (
        <DaySection day={tomorrow} id="today.tomorrow" title={bucketLabels.tomorrow} defaultCollapsed>
          <Agenda rows={next} day={tomorrow} links={links} />
        </DaySection>
      ) : null}
      {finished.length ? (
        <CollapsibleSection id="today.completed" title="Completed" titleClassName="text-success">
          <TaskList tasks={finished} links={links} selectable={false} />
        </CollapsibleSection>
      ) : null}
      {held.length ? (
        <CollapsibleSection id="today.waiting" title="Waiting">
          <TaskList tasks={held} links={links} selectable={false} />
        </CollapsibleSection>
      ) : null}
    </>
  );
}

/** The day by the clock, from what the list reads and `GET /day-timeline`; says so if that cannot be read. */
async function Board({ day, calendar, plan, settings }) {
  const [{ data, error }, { events }] = await Promise.all([getApiData(`/day-timeline${query({ day })}`), calendar]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <div className="@container/board">
      <DayBoard board={data} events={events} plan={plan} workStart={settings?.work_start} workEnd={settings?.work_end} />
    </div>
  );
}

export default async function TodayPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  const day = dayOf(params.day) || now;
  const isToday = day === now;
  // Today also lists tomorrow; any other day is that day alone. Events come from the calendars you count (Plan → Planning Settings).
  // They are read at Google, which is the slow part: the read starts at once but the page does not wait for it. The tasks are shown
  // as soon as they are here, and the events arrive among them (see `Listing`).
  const planned = dayPlan(day, day >= now);
  const calendar = Promise.all([getApiData(`/calendar/events${query({ from: day, to: isToday ? addDays(now, 1) : day })}`), planned]).then(([found, { times }]) => ({
    events: found.data?.events || [],
    problems: found.error ? [`Events could not be read: ${found.error}`] : found.data?.problems || [],
    times
  }));
  const [{ data, error }, waiting, completedResult, links, { plan }, planningSettings] = await Promise.all([
    getApiData('/tasks?scheduled=true&limit=500'),
    isToday ? getApiData('/tasks?hold=waiting&limit=500') : { data: [] },
    day < now ? getApiData(`/calendar/completed${query({ from: day, to: day })}`) : { data: { days: {} } },
    getLinks(),
    planned,
    getApiData('/planning/settings')
  ]);
  if (error) return <Notice>{error}</Notice>;
  // Waiting tasks have their own section, with the follow-ups that are due first; they are not also late or due today.
  const held = (waiting.data || []).filter((task) => task.hold === 'waiting').sort((left, right) => Number(!(left.follow_up_on && left.follow_up_on <= now)) - Number(!(right.follow_up_on && right.follow_up_on <= now)) || String(left.follow_up_on || '9').localeCompare(String(right.follow_up_on || '9')));
  // Oldest day first, so what has been late longest comes first.
  const open = data.filter((task) => task.hold !== 'waiting').sort((left, right) => String(scheduledDay(left) || '9').localeCompare(String(scheduledDay(right) || '9')));
  const finished = completedResult.data?.days?.[day] || [];
  // The plan has its column once it is made and has blocks on the day; a day that is over shows none.
  const hasPlan = day >= now && isPlanned(plan, day);
  // Show free time (Plan → Planning settings): on unless turned off.
  const showFreeTime = planningSettings.data?.show_free_time !== false;
  // Today's next task: picked from the lists in the order they show (the plan's times decide it), with a line about it.
  let next = null;
  // Nothing due soon: no task is pushed forward (see `hasFeaturedTask`).
  const quiet = !hasFeaturedTask(open, { today: now, workdays: planningSettings.data?.workdays });
  if (isToday && !hasPlan && !quiet) {
    const { times } = await planned;
    const late = lateBefore();
    const inOrder = (forDay, tasks) => dayAgenda({ day: forDay, today: late, tasks, times }).map((row) => row.task);
    const tomorrow = addDays(now, 1);
    const on = (forDay) => open.filter((task) => scheduledDay(task) === forDay);
    const dueNow = open.filter((item) => scheduledDay(item) >= late && scheduledDay(item) <= now);
    const task = pickNextTask(inOrder(now, open.filter((item) => scheduledDay(item) && scheduledDay(item) < late)), inOrder(now, dueNow), inOrder(tomorrow, on(tomorrow)));
    // The list does not carry the description.
    if (task) next = { task, context: contextLine(task, (await getApiData(`/tasks/${task.id}`)).data?.body) };
  }
  const listing = { day, now, open, held, finished, links, plan: hasPlan ? plan : null, showFreeTime, carded: next?.task.id ?? null, quiet };
  return (
    <>
      <PageHeading title={pageTitle(day, now)} detail={<>{pageTitleDate(day, now)}{day >= now ? <Suspense><DayLoad day={day} /></Suspense> : null}</>}>
        <DayNav day={day} today={now} past={day < now} plan={plan} />
        <NewTaskDialog icon />
      </PageHeading>
      <Suspense><CapacityBanner from={day} to={isToday ? addDays(now, 1) : day} said={day} /></Suspense>
      <TodayViews
        initial={(await cookies()).get(viewCookie)?.value === 'timeline' ? 'timeline' : 'list'}
        timeline={<Suspense fallback={<p className="text-sm text-muted-foreground" role="status">Reading…</p>}><Board day={day} calendar={calendar} plan={plan?.status === 'discarded' ? null : plan} settings={planningSettings.data} /></Suspense>}
        list={<>
      {next ? <NextTaskCard key={`${next.task.id}-${next.task.updated_at}`} task={next.task} context={next.context} /> : null}
      <Suspense fallback={<Listing {...listing} loading />}>
        <Listing {...listing} calendar={calendar} />
      </Suspense>
        </>}
      />
      {isToday ? <Suspense><EndOfDay /></Suspense> : null}
      {isToday ? <Suspense><WorkingLine day={now} /></Suspense> : null}
    </>
  );
}
