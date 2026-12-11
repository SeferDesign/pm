import Link from 'next/link';
import { getApiData } from '../../../lib/api.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';
import PlanSettings from '../../../components/PlanSettings.js';

export const metadata = { title: 'Planning settings' };

export default async function PlanSettingsPage() {
  const [settings, calendars] = await Promise.all([getApiData('/planning/settings'), getApiData('/calendars')]);
  if (settings.error) return <Notice>{settings.error}</Notice>;
  if (calendars.error) return <Notice>{calendars.error}</Notice>;
  return (
    <>
      <PageHeading title="Planning settings" description={settings.data.personal ? 'How your days are planned. These are your own rules: nothing is built in, and changing them does not affect anyone else.' : 'How days are planned. Nothing is built in: change any of it. (This is the shared copy; people who sign in keep their own.)'}><Link href="/plan" className="text-sm underline-offset-4 hover:underline">Back to the plan</Link></PageHeading>
      <PlanSettings settings={settings.data} calendars={calendars.data.calendars} target={calendars.data.target} />
    </>
  );
}
