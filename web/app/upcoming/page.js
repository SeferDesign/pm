import { Suspense } from 'react';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { asleep, lateBefore, today } from '../../lib/format.js';
import { addDays, EVENT_DAYS_AHEAD, listedDay, monthOf, monthWeeks, showOf, upcomingGroups } from '../../lib/schedule.js';
import CapacityBanner from '../../components/CapacityBanner.js';
import { SelectButton, SelectionBar, TaskSelection } from '../../components/BulkBar.js';
import CollapsibleSection from '../../components/CollapsibleSection.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import Notice from '../../components/Notice.js';
import { PageHeading } from '@seferdesign/ui';
import TaskList from '../../components/TaskList.js';
import UpcomingCalendar from '../../components/UpcomingCalendar.js';
import UpcomingDay from '../../components/UpcomingDay.js';
import UpcomingNav, { ShowMenu, UpcomingSwitch } from '../../components/UpcomingNav.js';

export const metadata = { title: 'Upcoming' };

export default async function UpcomingPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  const view = params.view === 'calendar' ? 'calendar' : 'list';
  const show = showOf(params.show);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month || '') ? params.month : monthOf(now);
  // Events are read from the calendars you count (Plan → Planning Settings): the days the calendar shows, or today and the 90 days ahead for the list.
  const weeks = monthWeeks(month);
  const range = view === 'calendar' ? { from: weeks[0][0], to: weeks.at(-1)[6] } : { from: now, to: addDays(now, EVENT_DAYS_AHEAD) };
  const yesterday = addDays(now, -1);
  const wantsCompleted = view === 'calendar' && show !== 'events' && range.from <= yesterday;
  // The calendar's past days say how many tasks were finished on them (not for Events only).
  // Active projects with a target date go with the tasks and events (under All): the day a project is due is part of what is coming up.
  const [tasksResult, eventsResult, completedResult, links, projectsResult] = await Promise.all([
    show === 'events' ? { data: [] } : getApiData('/tasks?scheduled=true&limit=500'),
    show === 'tasks' ? { data: { events: [], problems: [] } } : getApiData(`/calendar/events${query(range)}`),
    wantsCompleted ? getApiData(`/calendar/completed${query({ from: range.from, to: yesterday < range.to ? yesterday : range.to })}`) : { data: { days: {} } },
    getLinks(),
    show === 'all' ? getApiData('/projects?status=active') : { data: [] }
  ]);
  if (tasksResult.error) return <Notice>{tasksResult.error}</Notice>;
  const tasks = tasksResult.data;
  const events = eventsResult.data?.events || [];
  const completed = completedResult.data?.days || {};
  const problems = [
    ...(eventsResult.error ? [`Events could not be read: ${eventsResult.error}`] : eventsResult.data?.problems || []),
    ...(completedResult.error ? [`Finished tasks could not be read: ${completedResult.error}`] : [])
  ];
  const targets = (projectsResult.data || []).filter((project) => project.target_date);
  // Snoozed tasks are one folded group at the end, not dimmed rows among the days.
  const snoozed = tasks.filter((task) => asleep(task, now)).sort((left, right) => String(left.follow_up_on).localeCompare(String(right.follow_up_on)));
  const groups = upcomingGroups(tasks.filter((task) => !asleep(task, now)), now, undefined, lateBefore());
  const targetGroups = upcomingGroups(targets, now, (project) => project.target_date);
  // An event that is over is not overdue: it is not listed at all.
  const eventGroups = upcomingGroups(events, now, (event) => listedDay(event, now));
  eventGroups[0].items = [];
  const listed = groups.map((group, index) => ({ ...group, events: eventGroups[index].items, targets: targetGroups[index].items }))
    .filter((group) => group.items.length || group.events.length || group.targets.length);
  const empty = !listed.length && !snoozed.length;
  const nothing = { all: 'Nothing scheduled. Plan a task or set a due date.', tasks: 'No tasks scheduled. Plan a task or set a due date.', events: `No events in the next ${EVENT_DAYS_AHEAD} days on the calendars you use.` }[show];
  const selectable = view === 'list' ? listed.flatMap((group) => group.items) : [];
  return (
    <TaskSelection tasks={selectable} barAtPage>
      <PageHeading title="Upcoming" centre={<UpcomingSwitch view={view} month={month} show={show} />}>
        {selectable.length ? <SelectButton /> : null}
        <ShowMenu view={view} month={month} show={show} />
        <NewTaskDialog icon />
      </PageHeading>
      {view === 'calendar' ? <UpcomingNav month={month} today={now} show={show} /> : null}
      {show === 'events' ? null : <Suspense><CapacityBanner from={now} to={addDays(now, 27)} /></Suspense>}
      {problems.map((problem) => <p key={problem} className="text-sm text-danger">{problem}</p>)}
      {view === 'calendar' ? <div data-wide><UpcomingCalendar key={`${month}-${show}`} month={month} today={now} tasks={tasks} events={events} targets={targets} completed={completed} links={links} show={show} /></div> : null}
      {view === 'list' && empty ? <p className="text-sm text-muted-foreground">{nothing}</p> : null}
      {view === 'list' && listed.length ? (
        <div className="grid">
          {listed.map((group) => <UpcomingDay key={group.key} group={group} today={now} links={links} add={show !== 'events'} withEvents={show !== 'tasks'} />)}
        </div>
      ) : null}
      {view === 'list' && snoozed.length ? (
        <CollapsibleSection id="upcoming.snoozed" title="Snoozed" defaultCollapsed>
          <TaskList tasks={snoozed} links={links} />
        </CollapsibleSection>
      ) : null}
      <SelectionBar />
    </TaskSelection>
  );
}
