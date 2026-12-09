import { getApiData, getLinks } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';

export const metadata = { title: 'Add project' };

export default async function NewProjectPage({ searchParams }) {
  const { client } = await searchParams;
  const [{ data, error }, accounts, links] = await Promise.all([getApiData('/clients'), getApiData('/accounts'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Add project" description="Projects found in your notes folder are added for you. Add one here to follow a GitHub repository or ClickUp list." />
      <ProjectForm clients={data} defaultClient={client} accounts={accounts.data?.accounts || []} notesRoot={links.notesRoot} />
    </>
  );
}
