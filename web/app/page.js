import { Suspense } from 'react';
import Link from 'next/link';
import { getApiData, getLinks } from '../lib/api.js';
import { today } from '../lib/format.js';
import { addDays, bucketLabels, bucketTasks } from '../lib/schedule.js';
import Notice from '../components/Notice.js';
import NewTaskDialog from '../components/NewTaskDialog.js';
import CapacityBanner from '../components/CapacityBanner.js';
import CollapsibleSection from '../components/CollapsibleSection.js';
import PageHeading from '../components/PageHeading.js';
import TaskList from '../components/TaskList.js';

export const metadata = { title: 'Today' };

const sections = ['overdue', 'today', 'tomorrow'];

export default async function TodayPage() {
  const [{ data, error }, waiting, links] = await Promise.all([getApiData('/tasks?scheduled=true&limit=500'), getApiData('/tasks?hold=waiting&limit=500'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  // Waiting tasks have their own section, with the follow-ups that are due first; they are not also late or due today.
  const now = today();
  const held = (waiting.data || []).filter((task) => task.hold === 'waiting').sort((left, right) => Number(!(left.follow_up_on && left.follow_up_on <= now)) - Number(!(right.follow_up_on && right.follow_up_on <= now)) || String(left.follow_up_on || '9').localeCompare(String(right.follow_up_on || '9')));
  const buckets = bucketTasks(data.filter((task) => task.hold !== 'waiting'), now);
  const empty = sections.every((name) => !buckets[name].length) && !held.length;
  return (
    <>
      <PageHeading title="Today" description="What needs your attention now: overdue tasks and the ones planned for or due today and tomorrow.">
        <NewTaskDialog />
      </PageHeading>
      <Suspense><CapacityBanner from={today()} to={addDays(today(), 1)} /></Suspense>
      {empty ? <p className="text-sm text-muted-foreground">Nothing is overdue, or planned or due today or tomorrow. See <Link href="/upcoming" className="underline underline-offset-4">Upcoming</Link> for what is further out, or <Link href="/plan" className="underline underline-offset-4">plan the day</Link>.</p> : null}
      {sections.filter((name) => buckets[name].length).map((name) => (
        <CollapsibleSection key={name} id={`today.${name}`} title={bucketLabels[name]} titleClassName={name === 'overdue' ? 'text-danger' : undefined} note={buckets[name].length}>
          <TaskList tasks={buckets[name]} links={links} />
        </CollapsibleSection>
      ))}
      {held.length ? (
        <CollapsibleSection id="today.waiting" title="Waiting" note={held.length}>
          <TaskList tasks={held} links={links} />
        </CollapsibleSection>
      ) : null}
    </>
  );
}
