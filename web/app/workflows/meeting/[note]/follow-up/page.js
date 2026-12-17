import Link from 'next/link';
import { getApiData } from '../../../../../lib/api.js';
import MeetingFollowUp from '../../../../../components/MeetingFollowUp.js';
import Notice from '../../../../../components/Notice.js';
import PageHeading from '../../../../../components/PageHeading.js';

export const metadata = { title: 'Meeting Follow-up' };

export default async function MeetingFollowUpPage({ params }) {
  const { note: id } = await params;
  const [meeting, projects, clients] = await Promise.all([getApiData(`/workflows/meeting-followup/${encodeURIComponent(id)}`), getApiData('/projects'), getApiData('/clients')]);
  if (meeting.error) return <Notice>{meeting.error}</Notice>;
  if (projects.error) return <Notice>{projects.error}</Notice>;
  if (clients.error) return <Notice>{clients.error}</Notice>;
  const { note, attendees, status } = meeting.data;
  return (
    <>
      <PageHeading title="Meeting Follow-up" description={<><Link href={`/notes/${note.id}`} className="hover:underline">{note.title}</Link>{note.client ? ` · ${note.client.name}` : ''}</>} />
      <MeetingFollowUp note={note} attendees={attendees} projects={projects.data} clients={clients.data} status={status} />
    </>
  );
}
