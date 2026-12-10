import { getApiData } from '../../lib/api.js';
import NewNoteButton from '../../components/NewNoteButton.js';
import NotesSyncStatus from '../../components/NotesSyncStatus.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import PmNotesList from '../../components/PmNotesList.js';

export const metadata = { title: 'Notes' };

export default async function NotesPage() {
  const { data, error } = await getApiData('/notes/pm');
  if (error) return <Notice>{error}</Notice>;
  // Older servers have no sync status: the page just goes without it.
  const { data: sync } = await getApiData('/notes/sync');
  return (
    <>
      <PageHeading title="Notes" description="Notes you write in pm, in Markdown. pm agent keeps each one as a file in ~/.pm/notes on your Mac, and brings back what you change there.">
        <NewNoteButton />
      </PageHeading>
      {sync ? <NotesSyncStatus initial={sync} /> : null}
      <PmNotesList notes={data} empty="No notes yet. Start one here, or on a client's or project's Notes tab." />
    </>
  );
}
