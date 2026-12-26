import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { getApiData } from '../../../lib/api.js';
import NoteEditor from '../../../components/NoteEditor.js';
import NoteOutline from '../../../components/NoteOutline.js';
import Notice from '../../../components/Notice.js';

export const metadata = { title: 'Note' };

export default async function NotePage({ params }) {
  const { id } = await params;
  const path = `/notes/pm/${encodeURIComponent(id)}`;
  const [{ data: note, error }, { data: outline }] = await Promise.all([getApiData(path), getApiData(`${path}/outline`)]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      {/* The editor's own heading is the title on screen. */}
      <h1 className="sr-only">{note.title}</h1>
      <Link href="/notes" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" aria-hidden="true" />Notes</Link>
      <div className={outline?.client ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]' : undefined}>
        <NoteEditor key={note.id} note={note} />
        {outline?.client ? <NoteOutline outline={outline} currentTask={note.task?.id ?? null} /> : null}
      </div>
    </>
  );
}
