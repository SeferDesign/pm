import { getApiData, getLinks } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { bucketLabels, bucketTasks, monthOf } from '../../lib/schedule.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';
import UpcomingCalendar from '../../components/UpcomingCalendar.js';
import UpcomingNav from '../../components/UpcomingNav.js';

export const metadata = { title: 'Upcoming' };

export default async function UpcomingPage({ searchParams }) {
  const params = await searchParams;
  const now = today();
  const view = params.view === 'calendar' ? 'calendar' : 'list';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month || '') ? params.month : monthOf(now);
  const [{ data, error }, links] = await Promise.all([getApiData('/tasks?scheduled=true&limit=500'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  const buckets = bucketTasks(data, now);
  const empty = Object.values(buckets).every((list) => !list.length);
  return (
    <>
      <PageHeading title="Upcoming" description="Open tasks with a day: the one you planned them for (the calendar button on a task), or else their due date." />
      <UpcomingNav view={view} month={month} today={now} />
      {view === 'calendar' ? <UpcomingCalendar key={month} month={month} today={now} tasks={data} links={links} /> : null}
      {view === 'list' && empty ? <p className="text-sm text-muted-foreground">Nothing is scheduled. Plan a task from its row, or give it a due date at its source.</p> : null}
      {view === 'list' ? Object.entries(buckets).filter(([, list]) => list.length).map(([name, list]) => (
        <section key={name} className="grid gap-3">
          <div className="section-heading">
            <h2 className={name === 'overdue' ? 'text-danger' : undefined}>{bucketLabels[name]}</h2>
            <span className="section-note">{list.length}</span>
          </div>
          <TaskList tasks={list} links={links} />
        </section>
      )) : null}
    </>
  );
}
