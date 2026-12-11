import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import OnboardingForm from '../../../components/OnboardingForm.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'Onboarding' };

export default async function OnboardingPage() {
  const [session, clients] = await Promise.all([getApiData('/session'), getApiData('/clients')]);
  const { data, error } = session;
  if (error) return <Notice>{error}</Notice>;
  if (clients.error) return <Notice>{clients.error}</Notice>;
  return (
    <>
      <PageHeading title="Onboarding" description="Set up a new client, or a new project for a client that is already a Linear initiative, in pm and, when you manage the work in Linear, there too." />
      <OnboardingForm linearConnected={Boolean(data.sources?.linear)} clients={clients.data.filter((client) => client.linear_initiative?.id)} />
    </>
  );
}
