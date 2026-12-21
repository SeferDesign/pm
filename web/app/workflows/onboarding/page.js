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
      <PageHeading title="Onboard Client" description="Set up a new client, or a new project for a client you already have, in pm. A GitHub repository can be made for the project as well." />
      <OnboardingForm githubConnected={Boolean(data.sources?.github)} clients={clients.data.filter((client) => client.status !== 'done')} />
    </>
  );
}
