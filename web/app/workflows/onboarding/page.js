import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import OnboardingForm from '../../../components/OnboardingForm.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'Onboard Client' };

export default async function OnboardingPage() {
  const [session, clients] = await Promise.all([getApiData('/session'), getApiData('/clients')]);
  const { data, error } = session;
  if (error) return <Notice>{error}</Notice>;
  if (clients.error) return <Notice>{clients.error}</Notice>;
  return (
    <>
      <PageHeading title="Onboard Client" description="Add a client or project, with an optional GitHub repository." />
      <OnboardingForm githubConnected={Boolean(data.sources?.github)} clients={clients.data.filter((client) => client.status !== 'done')} />
    </>
  );
}
