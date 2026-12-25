import { getApiData } from '../../../lib/api.js';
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
        <PageHeading title="Wrap Up" />
        <WrapUpForm key={data.task.id} data={data} />
      </>
    );
  }
  const { data, error } = await getApiData('/wrap-ups');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Wrap Up" />
      {data.count ? <WrapUpList items={data.items} /> : (
        <Empty className="flex-none border px-4 py-6 md:px-4 md:py-6"><EmptyDescription>Nothing to wrap up.</EmptyDescription></Empty>
      )}
    </>
  );
}
