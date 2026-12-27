import NotesScreen from '../../components/NotesScreen.js';

export const metadata = { title: 'Notes' };

export default async function NotesPage({ searchParams }) {
  return <NotesScreen params={await searchParams} />;
}
