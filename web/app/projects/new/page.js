import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import ProjectForm from '../../../components/ProjectForm.js';
import { projectSeed } from '../../../lib/linear.js';

export const metadata = { title: 'Add Project' };

export default async function NewProjectPage({ searchParams }) {
  const query = await searchParams;
  const { client } = query;
  const seed = projectSeed(query);
  const [{ data, error }, accounts] = await Promise.all([getApiData('/clients'), getApiData('/accounts')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Add Project" description={seed ? `It will follow the Linear project ${seed.linear_targets[0].name || seed.linear_targets[0].id}.` : 'Add one to follow a GitHub repository, a ClickUp list, a Linear project, a Jira project or a Bitbucket repository.'} />
      <ProjectForm clients={data} defaultClient={client} accounts={accounts.data?.accounts || []} initial={seed} />
    </>
  );
}
