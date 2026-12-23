import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';

export const metadata = { title: 'Add Project' };

export default async function NewProjectPage({ searchParams }) {
  const query = await searchParams;
  const { client } = query;
  const [{ data, error }, accounts] = await Promise.all([getApiData('/clients'), getApiData('/accounts')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Add Project" description="Keep its tasks in pm, or connect a source." />
      <ProjectForm clients={data} defaultClient={client} accounts={accounts.data?.accounts || []} />
    </>
  );
}
