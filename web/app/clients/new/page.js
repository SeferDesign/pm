import { getLinks } from '../../../lib/api.js';
import ClientForm from '../../../components/ClientForm.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'Add client' };

export default async function NewClientPage({ searchParams }) {
  const { name, notes } = await searchParams;
  const links = await getLinks();
  return (
    <>
      <PageHeading title="Add client" description={notes ? `From the notes at ${notes}.` : undefined} />
      <ClientForm notesRoot={links.notesRoot} initial={{ name, notes_folder: notes }} />
    </>
  );
}
