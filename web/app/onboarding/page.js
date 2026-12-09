import { getApiData } from '../../lib/api.js';
import Notice from '../../components/Notice.js';
import OnboardingForm from '../../components/OnboardingForm.js';
import PageHeading from '../../components/PageHeading.js';

export const metadata = { title: 'Onboarding' };

export default async function OnboardingPage() {
  const { data, error } = await getApiData('/session');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Onboarding" description="Set up a new client, and a first project if you have one, in pm and, when you manage the work in Linear, there too." />
      <OnboardingForm linearConnected={Boolean(data.sources?.linear)} />
    </>
  );
}
