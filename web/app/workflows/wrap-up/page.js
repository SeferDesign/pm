import Link from 'next/link';
import { getApiData } from '../../../lib/api.js';
import { plural } from '../../../lib/format.js';
import Notice from '../../../components/Notice.js';
import { PageHeading, Empty, EmptyDescription } from '@seferdesign/ui';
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
        <PageHeading title="Wrap Up" description="Finish a merged task, record what shipped and tell the client." />
        <WrapUpForm key={data.task.id} data={data} />
      </>
    );
  }
  const { data, error } = await getApiData('/wrap-ups');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Wrap Up" description={data.count ? `${plural(data.count, 'task')} merged in the last 30 days, not wrapped up.` : 'Finish a merged task, record what shipped and tell the client.'} />
      {data.count ? <WrapUpList items={data.items} /> : (
        <Empty className="flex-none border px-4 py-6 md:px-4 md:py-6"><EmptyDescription>Nothing to wrap up. Tasks show here once their pull request merges. For others, use <em>Wrap up…</em> in its <Link href="/tasks" className="underline underline-offset-4">More menu</Link>.</EmptyDescription></Empty>
      )}
    </>
  );
}
