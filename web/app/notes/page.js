import Link from 'next/link';
import { Handshake } from 'lucide-react';
import { getApiData, query } from '../../lib/api.js';
import NewNoteButton from '../../components/NewNoteButton.js';
import NotesSyncStatus from '../../components/NotesSyncStatus.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import PmNotesList from '../../components/PmNotesList.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';

export const metadata = { title: 'Notes' };

export default async function NotesPage({ searchParams }) {
  const params = await searchParams;
  const [{ data, error }, { data: sync }] = await Promise.all([getApiData(`/notes/pm${query({ q: params.q })}`), getApiData('/notes/sync')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      <PageHeading title="Notes" description="Notes you write in pm. pm agent keeps each one as a file in ~/.pm/notes on your Mac, and brings back what you change there.">
        <Button asChild size="sm" variant="outline"><Link href="/workflows/meeting"><Handshake aria-hidden="true" /> New Meeting</Link></Button>
        <NewNoteButton />
      </PageHeading>
      {sync ? <NotesSyncStatus initial={sync} /> : null}
      <form className="filter-row" action="/notes">
        <Input name="q" defaultValue={params.q || ''} placeholder="Search titles, text, clients and projects…" className="w-80" aria-label="Search" />
        <Button type="submit" variant="outline" size="sm">Filter</Button>
        <Link href="/notes" className="text-sm text-muted-foreground hover:underline">Clear</Link>
      </form>
      <PmNotesList notes={data} empty={params.q ? 'No notes match.' : "No notes yet. Start one here, or on a client's or project's Notes tab."} />
    </>
  );
}
