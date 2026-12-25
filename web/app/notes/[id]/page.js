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
  const [{ data: note, error }, { data: outline }, { data: notes }] = await Promise.all([getApiData(path), getApiData(`${path}/outline`), getApiData('/notes/pm?limit=100')]);
  if (error) return <Notice>{error}</Notice>;
  return (
    <>
      {/* The editor's own heading is the title on screen. */}
      <h1 className="sr-only">{note.title}</h1>
      <Link href="/notes" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="size-4" aria-hidden="true" />Notes</Link>
      {/* On a wide window the notes are beside the open one, so flipping between them needs no going back. */}
      <div className="grid items-start gap-6 xl:grid-cols-[14rem_minmax(0,1fr)]">
        <nav aria-label="Notes" className="sticky top-4 hidden max-h-[calc(100dvh-6rem)] overflow-y-auto xl:block">
          <ul className="grid gap-0.5 text-sm">
            {(notes || []).map((item) => (
              <li key={item.id}>
                <Link href={`/notes/${item.id}`} aria-current={item.id === note.id ? 'page' : undefined} className={`block truncate rounded-md px-2 py-1.5 hover:bg-accent ${item.id === note.id ? 'bg-accent font-medium' : 'text-muted-foreground'}`}>{item.title}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className={outline?.client ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]' : undefined}>
          <NoteEditor key={note.id} note={note} />
          {outline?.client ? <NoteOutline outline={outline} currentTask={note.task?.id ?? null} /> : null}
        </div>
      </div>
    </>
  );
}
