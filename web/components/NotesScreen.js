import Link from 'next/link';
import { ChevronLeft, Layers, NotebookPen, Trash2, Users } from 'lucide-react';
import { getApiData, query } from '../lib/api.js';
import { Button, ColorDot, FilterMenu, PageHeading } from '@seferdesign/ui';
import FilterBar from './FilterBar.js';
import NewNoteButton from './NewNoteButton.js';
import NoteEditor from './NoteEditor.js';
import NoteOutline from './NoteOutline.js';
import NotesColumns from './NotesColumns.js';
import NotesMenu from './NotesMenu.js';
import NotesSyncStatus from './NotesSyncStatus.js';
import Notice from './Notice.js';
import PmNotesList from './PmNotesList.js';

const pageSize = 50;

/** Notes: the list, and beside it the note with `id`, else (where there is room) the newest one listed. */
export default async function NotesScreen({ params, id = null }) {
  const deleted = params.view === 'deleted';
  const shown = Math.min(Math.max(Number(params.limit) || pageSize, pageSize), 500);
  // One more than is shown says whether there is more.
  const [{ data, error }, { data: sync }, { data: clients }, { data: projects }] = await Promise.all([
    getApiData(`/notes/pm${query({ q: params.q, client: params.client, project: params.project, deleted: deleted ? 'only' : undefined, limit: shown + 1 })}`),
    getApiData('/notes/sync'),
    getApiData('/clients'),
    getApiData(`/projects${query({ status: 'all', client: params.client })}`)
  ]);
  if (error) return <Notice>{error}</Notice>;
  const notes = data.slice(0, shown);
  const filtered = Boolean(params.q || params.client || params.project);
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
  const more = new URLSearchParams(search);
  more.set('limit', String(shown + pageSize));

  const openId = id ?? (deleted ? null : notes[0]?.id ?? null);
  const path = openId === null ? null : `/notes/pm/${encodeURIComponent(openId)}`;
  const [note, outline] = path ? await Promise.all([getApiData(path), getApiData(`${path}/outline`)]) : [null, null];

  const list = (
    <>
      <PageHeading title="Notes">
        <NotesMenu />
        <NewNoteButton variant="ghost" client={params.client} project={params.project} iconOnly />
      </PageHeading>
      {sync && !deleted ? <div className="text-xs [&>*]:border-0 [&>*]:p-0 [&>*]:text-xs empty:hidden"><NotesSyncStatus initial={sync} /></div> : null}
      <FilterBar action="/notes" active={filtered || deleted} formKey={`${params.q}|${params.client}|${params.project}|${params.view}`} submit={null}
        search={{ name: 'q', defaultValue: params.q, placeholder: 'Search notes', className: 'min-w-0 flex-1' }}>
        <FilterMenu key={`${params.client}|${params.project}|${params.view}`}
          filters={[
            { name: 'client', label: 'Client', icon: <Users />, value: params.client || '',
              options: [{ value: '', label: 'All clients', icon: <Users /> }, ...(clients || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))] },
            { name: 'project', label: 'Project', icon: <Layers />, value: params.project || '',
              options: [{ value: '', label: 'All projects', icon: <Layers /> }, ...(projects || []).map((project) => ({ value: String(project.id), label: project.name, description: params.client ? undefined : project.client_name }))] },
            { name: 'view', label: 'Recently deleted', icon: <Trash2 />, value: deleted ? 'deleted' : '',
              options: [{ value: '', label: 'Notes', icon: <NotebookPen /> }, { value: 'deleted', label: 'Recently deleted', icon: <Trash2 /> }] }
          ]} />
      </FilterBar>
      <PmNotesList notes={notes} deleted={deleted} compact selected={openId} search={search.toString()}
        empty={deleted ? 'Nothing deleted in the last 30 days.' : filtered ? 'No notes match.' : 'No notes yet.'} action={deleted || filtered ? null : <NewNoteButton />} />
      {data.length > shown ? <div className="flex justify-center"><Button asChild variant="ghost" size="sm"><Link href={`/notes?${more}`}>Show more</Link></Button></div> : null}
    </>
  );

  return (
    <NotesColumns list={list} opened={id !== null}>
      {note?.error ? <Notice>{note.error}</Notice> : note ? (
        <>
          {/* The editor's own heading is the title on screen. */}
          {id === null ? null : <h1 className="sr-only">{note.data.title}</h1>}
          {id === null ? null : <Link href="/notes" className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground group-data-[wide]/notes:hidden"><ChevronLeft className="size-4" aria-hidden="true" />Notes</Link>}
          <div className={outline.data?.client ? 'grid grid-cols-[minmax(0,1fr)] items-start gap-6 @5xl:grid-cols-[minmax(0,1fr)_16rem]' : 'grid grid-cols-[minmax(0,1fr)]'}>
            <NoteEditor key={note.data.id} note={note.data} focus={id !== null} />
            {outline.data?.client ? <NoteOutline outline={outline.data} currentTask={note.data.task?.id ?? null} /> : null}
          </div>
        </>
      ) : null}
    </NotesColumns>
  );
}
