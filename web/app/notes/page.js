import Link from 'next/link';
import { Handshake, Layers, NotebookPen, Trash2, Users } from 'lucide-react';
import { getApiData, query } from '../../lib/api.js';
import NewNoteButton from '../../components/NewNoteButton.js';
import NotesSyncStatus from '../../components/NotesSyncStatus.js';
import FilterBar from '../../components/FilterBar.js';
import FilterSelect from '../../components/FilterSelect.js';
import Notice from '../../components/Notice.js';
import PageHeading from '../../components/PageHeading.js';
import PmNotesList from '../../components/PmNotesList.js';
import { ColorDot } from '../../components/RichSelect.js';
import { Button } from '../../components/ui/button.js';

export const metadata = { title: 'Notes' };

const pageSize = 50;

export default async function NotesPage({ searchParams }) {
  const params = await searchParams;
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
  const more = new URLSearchParams(Object.entries({ ...params, limit: String(shown + pageSize) }).filter(([, value]) => value));
  return (
    <>
      <PageHeading title="Notes" description="Notes you write in pm. pm agent keeps each one as a file in ~/.pm/notes on your Mac, and brings back what you change there.">
        <Button asChild size="sm" variant="outline"><Link href="/workflows/meeting"><Handshake aria-hidden="true" /> New Meeting</Link></Button>
        <NewNoteButton />
      </PageHeading>
      {sync && !deleted ? <NotesSyncStatus initial={sync} /> : null}
      <FilterBar action="/notes" active={filtered || deleted} formKey={`${params.q}|${params.client}|${params.project}|${params.view}`}
        search={{ name: 'q', defaultValue: params.q, placeholder: 'Search titles, text, clients and projects…', className: 'w-full sm:w-60' }}>
        <FilterSelect name="view" defaultValue={deleted ? 'deleted' : ''} className="w-48" aria-label="Show"
          options={[{ value: '', label: 'Notes', icon: <NotebookPen /> }, { value: 'deleted', label: 'Recently deleted', icon: <Trash2 /> }]} />
        <FilterSelect name="client" defaultValue={params.client || ''} className="w-44" aria-label="Client"
          options={[{ value: '', label: 'All clients', icon: <Users /> }, ...(clients || []).map((client) => ({ value: client.slug, label: client.name, icon: <ColorDot color={client.color} /> }))]} />
        <FilterSelect name="project" defaultValue={params.project || ''} className="w-44" aria-label="Project"
          options={[{ value: '', label: 'All projects', icon: <Layers /> }, ...(projects || []).map((project) => ({ value: String(project.id), label: project.name, description: params.client ? undefined : project.client_name }))]} />
      </FilterBar>
      {deleted ? <p className="text-sm text-muted-foreground">Notes deleted in the last 30 days. Restoring one puts it back where it was, and pm agent brings its file back to your Mac.</p> : null}
      <PmNotesList notes={notes} deleted={deleted}
        empty={deleted ? 'Nothing deleted in the last 30 days.' : filtered ? 'No notes match.' : "No notes yet. Start one here, or on a client's or project's Notes tab."} />
      {data.length > shown ? <div className="flex justify-center"><Button asChild variant="outline" size="sm"><Link href={`/notes?${more}`}>Show more</Link></Button></div> : null}
    </>
  );
}
