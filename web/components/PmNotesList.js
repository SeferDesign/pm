import Link from 'next/link';
import { NotebookPen } from 'lucide-react';
import { timeAgo } from '../lib/format.js';
import { ClientPill, ProjectPill } from './EntityPills.js';

/** Notes written in pm, newest first, each opening in the editor. `pills` shows the client and project of each. */
export default function PmNotesList({ notes, pills = true, empty = 'No notes yet.' }) {
  if (!notes.length) return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="task-list">
      {notes.map((note) => (
        <li key={note.id} className="task-row">
          <NotebookPen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <Link href={`/notes/${note.id}`} className="task-title hover:underline">{note.title}</Link>
            <div className="task-meta">
              {pills && note.client ? <ClientPill slug={note.client.slug} name={note.client.name} color={note.client.color} /> : null}
              {pills && note.project ? <ProjectPill id={note.project.id} name={note.project.name} /> : null}
              <span className="truncate font-mono">{note.path}</span>
            </div>
          </div>
          <div className="task-meta shrink-0 sm:ml-auto"><span>edited {timeAgo(note.updated_at)}</span></div>
        </li>
      ))}
    </ul>
  );
}

/** A client's or project's own notes on its Notes tab, above the files from the notes folder. */
export function NotesSection({ notes, new: newButton }) {
  return (
    <section className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Written in pm</h2>
        {newButton}
      </div>
      <PmNotesList notes={notes} pills={false} empty="No notes written in pm yet." />
    </section>
  );
}
