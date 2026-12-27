import NotesScreen from '../../../components/NotesScreen.js';

export const metadata = { title: 'Note' };

export default async function NotePage({ params, searchParams }) {
  const { id } = await params;
  return <NotesScreen params={await searchParams} id={id} />;
}
