import Link from 'next/link';
import { NotebookPen } from 'lucide-react';
import { getApiData } from '../../../../lib/api.js';
import { timeAgo } from '../../../../lib/format.js';
import { ClientPill } from '../../../../components/EntityPills.js';
import Notice from '../../../../components/Notice.js';
import PageHeading from '../../../../components/PageHeading.js';

export const metadata = { title: 'Meeting Follow-up' };

export default async function MeetingFollowUpListPage() {
  const { data: notes, error } = await getApiData('/workflows/meeting-followup');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Meeting Follow-up" description="Meetings whose notes have not been gone through yet. Pick one to turn its action items into tasks and draft a recap." />
      {notes.length ? (
        <ul className="task-list">
          {notes.map((note) => (
            <li key={note.id} className="task-row">
              <NotebookPen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <Link href={`/workflows/meeting/${note.id}/follow-up`} className="task-title hover:underline">{note.title}</Link>
                <div className="task-meta">{note.client ? <ClientPill slug={note.client.slug} name={note.client.name} color={note.client.color} /> : null}</div>
              </div>
              <div className="task-meta shrink-0 sm:ml-auto"><span>edited {timeAgo(note.updated_at)}</span></div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No meeting is waiting for a follow-up. Start one from <Link href="/workflows/meeting" className="underline">New Meeting</Link>, or open any note and choose Follow up.</p>
      )}
    </>
  );
}
