import { getApiData } from '../../../lib/api.js';
import MeetingForm from '../../../components/MeetingForm.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'New Meeting' };

export default async function MeetingPage() {
  const [clients, projects] = await Promise.all([getApiData('/clients'), getApiData('/projects')]);
  if (clients.error) return <Notice>{clients.error}</Notice>;
  if (projects.error) return <Notice>{projects.error}</Notice>;
  return (
    <>
      <PageHeading title="New Meeting" description="Choose who the meeting is with and what it is about. pm starts a note for it, tied to them, and opens it." />
      <MeetingForm clients={clients.data} projects={projects.data} />
    </>
  );
}
