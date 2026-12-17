import Link from 'next/link';
import { getApiData } from '../../../lib/api.js';
import { plural } from '../../../lib/format.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import WrapUpForm from '../../../components/WrapUpForm.js';
import WrapUpList from '../../../components/WrapUpList.js';

export const metadata = { title: 'Wrap Up' };

export default async function WrapUpPage({ searchParams }) {
  const { task } = await searchParams;
  if (task) {
    const { data, error } = await getApiData(`/tasks/${encodeURIComponent(task)}/wrap-up`);
    if (error) return <Notice>{error}</Notice>;
    return (
      <>
        <PageHeading title="Wrap Up" description="Close the loop on a task whose pull request merged: finish it, record what shipped, tell the client and see what it frees." />
        <WrapUpForm key={data.task.id} data={data} />
      </>
    );
  }
  const { data, error } = await getApiData('/wrap-ups');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Wrap Up" description={data.count ? `${plural(data.count, 'task')} whose pull request merged in the last 30 days and that you have not wrapped up. Choose one.` : 'Close the loop on a task whose pull request merged: finish it, record what shipped, tell the client and see what it frees.'} />
      {data.count ? <WrapUpList items={data.items} /> : (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
          Nothing to wrap up. A task shows here once its pull request merges. To wrap up any other task, use <em>Wrap up…</em> in its <Link href="/tasks" className="underline underline-offset-4">More menu</Link>.
        </p>
      )}
    </>
  );
}
