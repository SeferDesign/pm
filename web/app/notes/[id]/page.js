import Link from 'next/link';
import { getApiData } from '../../../lib/api.js';
import NoteEditor from '../../../components/NoteEditor.js';
import NoteOutline from '../../../components/NoteOutline.js';
import Notice from '../../../components/Notice.js';
import PageHeading from '../../../components/PageHeading.js';

export const metadata = { title: 'Note' };

export default async function NotePage({ params }) {
  const { id } = await params;
  const { data: note, error } = await getApiData(`/notes/pm/${encodeURIComponent(id)}`);
  if (error) return <Notice>{error}</Notice>;
  // Older servers have no outline: the note just goes without its sidebar.
  const { data: outline } = await getApiData(`/notes/pm/${encodeURIComponent(id)}/outline`);
  return (
    <>
      <PageHeading title={note.title} description={(
        <>
          <Link href="/notes" className="hover:underline">Notes</Link>
          {note.client ? <> · <Link href={`/clients/${note.client.slug}?tab=notes`} className="hover:underline">{note.client.name}</Link></> : null}
          {note.project ? <> · <Link href={`/projects/${note.project.id}?tab=notes`} className="hover:underline">{note.project.name}</Link></> : null}
          {note.task ? <> · <Link href={`/tasks/${note.task.id}`} className="hover:underline">{note.task.external_id}</Link></> : null}
        </>
      )} />
      <div className={outline?.client ? 'grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]' : undefined}>
        <NoteEditor note={note} />
        {outline ? <NoteOutline outline={outline} currentTask={note.task?.id ?? null} /> : null}
      </div>
    </>
  );
}
