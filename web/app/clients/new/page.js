import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import OnboardingForm from '../../../components/OnboardingForm.js';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Add client' };

export default async function NewClientPage({ searchParams }) {
  const { name } = await searchParams;
  const { data, error } = await getApiData('/session');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Add client" />
      <OnboardingForm githubConnected={Boolean(data.sources?.github)} initialName={name} />
    </>
  );
}
