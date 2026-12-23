import ClientForm from '../../../components/ClientForm.js';
import { PageHeading } from '@seferdesign/ui';

export const metadata = { title: 'Add Client' };

export default async function NewClientPage({ searchParams }) {
  const { name } = await searchParams;
  return (
    <>
      <PageHeading title="Add Client" />
      <ClientForm initial={{ name }} />
    </>
  );
}
