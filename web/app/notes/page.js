import { getApiData } from '../../lib/api.js';
import NewNoteButton from '../../components/NewNoteButton.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import PmNotesList from '../../components/PmNotesList.js';

export const metadata = { title: 'Notes' };

export default async function NotesPage() {
  const { data, error } = await getApiData('/notes/pm');
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Notes" description="Notes you write in pm, in Markdown. pm agent keeps each one as a file in the “pm notes” folder of your notes folder, and brings back what you change there.">
        <NewNoteButton />
      </PageHeading>
      <PmNotesList notes={data} empty="No notes yet. Start one here, or on a client's or project's Notes tab." />
    </>
  );
}
