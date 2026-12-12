import Link from 'next/link';
import { getApiData, getLinks } from '../lib/api.js';
import { today } from '../lib/format.js';
import { bucketLabels, bucketTasks } from '../lib/schedule.js';
import Notice from '../components/Notice.js';
import NewTaskDialog from '../components/NewTaskDialog.js';
import PageHeading from '../components/PageHeading.js';
import TaskList from '../components/TaskList.js';
import AssignedToYou from '../components/AssignedToYou.js';

export const metadata = { title: 'Today' };

const sections = ['overdue', 'today', 'tomorrow'];

export default async function TodayPage() {
  const [{ data, error }, links, assigned] = await Promise.all([getApiData('/tasks?scheduled=true&limit=500'), getLinks(), getApiData('/tasks?assigned=true&limit=50')]);
  if (error) return <Notice>{error}</Notice>;
  const buckets = bucketTasks(data, today());
  const empty = sections.every((name) => !buckets[name].length);
  return (
    <>
      <PageHeading title="Today" description="What needs your attention now: overdue tasks and the ones planned for or due today and tomorrow.">
        <NewTaskDialog />
      </PageHeading>
      <AssignedToYou tasks={assigned.data} />
      {empty && !assigned.data?.length ? <p className="text-sm text-muted-foreground">Nothing is overdue, or planned or due today or tomorrow. See <Link href="/upcoming" className="underline underline-offset-4">Upcoming</Link> for what is further out, or <Link href="/plan" className="underline underline-offset-4">plan the day</Link>.</p> : null}
      {sections.filter((name) => buckets[name].length).map((name) => (
        <section key={name} className="grid gap-3">
          <div className="section-heading">
            <h2 className={name === 'overdue' ? 'text-danger' : undefined}>{bucketLabels[name]}</h2>
            <span className="section-note">{buckets[name].length}</span>
          </div>
          <TaskList tasks={buckets[name]} links={links} />
        </section>
      ))}
    </>
  );
}
