import { getApiData, getLinks } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import { bucketLabels, bucketTasks } from '../../lib/schedule.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';

export const metadata = { title: 'Upcoming' };

export default async function UpcomingPage() {
  const [{ data, error }, links] = await Promise.all([getApiData('/tasks?scheduled=true&limit=500'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  const buckets = bucketTasks(data, today());
  const empty = Object.values(buckets).every((list) => !list.length);
  return (
    <>
      <PageHeading title="Upcoming" description="Open tasks with a day: the one you planned them for (the calendar button on a task), or else their due date." />
      {empty ? <p className="text-sm text-muted-foreground">Nothing is scheduled. Plan a task from its row, or give it a due date at its source.</p> : null}
      {Object.entries(buckets).filter(([, list]) => list.length).map(([name, list]) => (
        <section key={name} className="grid gap-3">
          <div className="section-heading">
            <h2 className={name === 'overdue' ? 'text-danger' : undefined}>{bucketLabels[name]}</h2>
            <span className="section-note">{list.length}</span>
          </div>
          <TaskList tasks={list} links={links} />
        </section>
      ))}
    </>
  );
}
