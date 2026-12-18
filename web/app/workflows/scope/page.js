import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import ScopeForm from '../../../components/ScopeForm.js';

export const metadata = { title: 'Scope a Project' };

export default async function ScopePage({ searchParams }) {
  const params = await searchParams;
  const [session, clients, projects, notes] = await Promise.all([getApiData('/session'), getApiData('/clients'), getApiData('/projects'), getApiData('/notes/pm')]);
  for (const answer of [session, clients, projects, notes]) if (answer.error) return <Notice>{answer.error}</Notice>;
  const first = (value) => (Array.isArray(value) ? value[0] : value) || '';
  return (
    <>
      <PageHeading title="Scope a Project" description="Paste a brief, an email or a call transcript, or choose a note. AI proposes a project with its tasks and milestones; you edit it, and nothing is created until you confirm." />
      <ScopeForm clients={clients.data} projects={projects.data} notes={notes.data} linearConnected={Boolean(session.data.sources?.linear)} githubConnected={Boolean(session.data.sources?.github)}
        initial={{ client: first(params.client), project: first(params.project), note: first(params.note), launch: first(params.launch) }} />
    </>
  );
}
