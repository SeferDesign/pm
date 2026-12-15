import Link from 'next/link';
import { getApiData, getLinks, query } from '../../lib/api.js';
import { today } from '../../lib/format.js';
import Notice from '../../components/Notice.js';
import NewTaskDialog from '../../components/NewTaskDialog.js';
import PageHeading from '../../components/PageHeading.js';
import TaskList from '../../components/TaskList.js';

export const metadata = { title: 'Needs My Attention' };

export default async function AttentionPage() {
  const [{ data, error }, links] = await Promise.all([getApiData(`/tasks${query({ attention: true, today: today() })}`), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Needs My Attention" description="Open tasks that are overdue or in review, the longest overdue first.">
        <NewTaskDialog />
      </PageHeading>
      {data.length ? <TaskList tasks={data} links={links} /> : (
        <p className="text-sm text-muted-foreground">Nothing is overdue or in review. See <Link href="/" className="underline underline-offset-4">Today</Link> for what is on for today.</p>
      )}
    </>
  );
}
