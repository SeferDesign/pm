import { Suspense } from 'react';
import { getApiData, getLinks, query } from '../lib/api.js';
import { dayAgenda } from '../lib/agenda.js';
import { combinedRows, freeSpans, isPlanned } from '../lib/combined.js';
import { lateBefore, nowLocal, today } from '../lib/format.js';
import { contextLine, hasFeaturedTask, pickNextTask } from '../lib/next-task.js';
import { pageTitle, pageTitleDate } from '../lib/plan.js';
import { addDays, bucketLabels, scheduledDay } from '../lib/schedule.js';
import Agenda from '../components/Agenda.js';
import { SelectButton, SelectionBar, TaskSelection } from '../components/BulkBar.js';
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
import EndOfDay from '../components/EndOfDay.js';
import { PageHeading } from '@seferdesign/ui';
import TaskList from '../components/TaskList.js';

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
  // One Select button for every list on the page.
  const selectable = [...rows.flatMap((row) => (row.kind === 'task' ? [row.task] : row.kind === 'slot' ? row.tasks : [])), ...next.filter((row) => row.kind !== 'event').map((row) => row.task), ...held];
  return (
    <TaskSelection tasks={selectable} barAtPage>
      {loading ? <p className="text-sm text-muted-foreground" role="status">Reading your calendar…</p> : null}
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {empty ? (
        <p className="text-sm text-muted-foreground">Nothing due.</p>
      ) : null}
      <div className="empty:hidden"><SelectButton /></div>
      {/* A planned day has its meetings in the plan's column. With a card above, or nothing to feature, this line is for meetings only. */}
      {isToday && !loading && !plan ? (
        <NextUp day={now} events={events.filter((event) => !event.all_day && event.days.includes(now))}
          task={carded || quiet ? null : agenda(now, [...overdue, ...onDay(now)]).find((row) => row.kind === 'task')?.task ?? null} />
      ) : null}
      {rows.length ? (
        <DaySection header={false} day={day >= now ? day : null}>
          <CombinedDay rows={rows} day={day} late={late < day ? late : day} links={links} overdue={overdue} booked={plan?.status === 'locked'}
            planned={plan ? plan.blocks.filter((block) => block.start_local.slice(0, 10) === day).reduce((sum, block) => sum + block.minutes, 0) : null} />
        </DaySection>
      ) : null}
      {isToday && !empty ? (
        <DaySection day={tomorrow} id="today.tomorrow" title={bucketLabels.tomorrow} defaultCollapsed>
          <Agenda rows={next} day={tomorrow} links={links} />
        </DaySection>
      ) : null}
      {finished.length ? (
        <CollapsibleSection id="today.completed" title="Completed" titleClassName="text-success">
          <TaskList tasks={finished} links={links} />
        </CollapsibleSection>
      ) : null}
      {held.length ? (
        <CollapsibleSection id="today.waiting" title="Waiting">
          <TaskList tasks={held} links={links} />
        </CollapsibleSection>
      ) : null}
      <SelectionBar />
    </TaskSelection>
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
  const quiet = !hasFeaturedTask(open, { today: now, lateBefore: lateBefore(), workdays: planningSettings.data?.workdays });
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
      <Suspense><CapacityBanner from={day} to={isToday ? addDays(now, 1) : day} /></Suspense>
      {next ? <NextTaskCard key={`${next.task.id}-${next.task.updated_at}`} task={next.task} context={next.context} /> : null}
      <Suspense fallback={<Listing {...listing} loading />}>
        <Listing {...listing} calendar={calendar} />
      </Suspense>
      {isToday ? <Suspense><EndOfDay /></Suspense> : null}
    </>
  );
}
