import ClientForm from '../../../components/ClientForm.js';
import PageHeading from '../../../components/PageHeading.js';
import { clientSeed } from '../../../lib/linear.js';

export const metadata = { title: 'Add client' };

export default async function NewClientPage({ searchParams }) {
  const query = await searchParams;
  const { name } = query;
  const initiative = clientSeed(query);
  return (
    <>
      <PageHeading title="Add client" description={initiative ? `It will be tied to the Linear initiative ${initiative.name || initiative.id}.` : undefined} />
      <ClientForm initial={{ name, linear_initiative: initiative }} />
    </>
  );
}
