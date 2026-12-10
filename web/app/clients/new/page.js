import { getLinks } from '../../../lib/api.js';
import ClientForm from '../../../components/ClientForm.js';
import PageHeading from '../../../components/PageHeading.js';
import { clientSeed } from '../../../lib/linear.js';

export const metadata = { title: 'Add client' };

export default async function NewClientPage({ searchParams }) {
  const query = await searchParams;
  const { name, notes } = query;
  const initiative = clientSeed(query);
  const links = await getLinks();
  return (
    <>
      <PageHeading title="Add client" description={notes ? `From the notes at ${notes}.` : initiative ? `It will be tied to the Linear initiative ${initiative.name || initiative.id}.` : undefined} />
      <ClientForm notesRoot={links.notesRoot} initial={{ name, notes_folder: notes, linear_initiative: initiative }} />
    </>
  );
}
