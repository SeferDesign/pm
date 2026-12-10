import { getApiData, getLinks } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';
import { projectSeed } from '../../../lib/linear.js';

export const metadata = { title: 'Add project' };

export default async function NewProjectPage({ searchParams }) {
  const query = await searchParams;
  const { client } = query;
  const seed = projectSeed(query);
  const [{ data, error }, accounts, links] = await Promise.all([getApiData('/clients'), getApiData('/accounts'), getLinks()]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Add project" description={seed ? `It will follow the Linear project ${seed.linear_targets[0].name || seed.linear_targets[0].id}.` : 'Projects found in your notes folder are added for you. Add one here to follow a GitHub repository or ClickUp list.'} />
      <ProjectForm clients={data} defaultClient={client} accounts={accounts.data?.accounts || []} notesRoot={links.notesRoot} initial={seed} />
    </>
  );
}
