import Link from 'next/link';
import { ListChecks, NotebookPen } from 'lucide-react';
import { checkLabel } from '../lib/checklist.js';
import { timeAgo } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import { NoteSyncBadge } from './NoteSyncBadge.js';
import RestoreNoteButton from './RestoreNoteButton.js';
import { Badge } from './ui/badge.js';
import { badgeVariants } from './ui/badge.js';

const pill = `${badgeVariants({ variant: 'outline' })} px-1.5 py-0 text-[11px] font-normal text-muted-foreground hover:text-foreground`;

/** The task a note is tied to, as a pill: its source's logo and key, linking to the task. */
export function TaskPill({ task }) {
  return <Link href={`/tasks/${task.id}`} className={pill} title={task.title}><BrandIcon source={task.source} className="size-3" />{task.external_id}</Link>;
}

/**
 * Notes, newest first, each opening in the editor. `pills` shows each one's client and project; its task is always shown
 * (a project's Notes tab lists its tasks' notes too).
 */
export default function PmNotesList({ notes, pills = true, empty = 'No notes yet.', deleted = false }) {
  if (!notes.length) return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="task-list">
      {notes.map((note) => (
        <li key={note.id} className="task-row">
          <NotebookPen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            {deleted ? <span className="task-title">{note.title}</span> : <Link href={`/notes/${note.id}`} className="task-title hover:underline">{note.title}</Link>}
            {note.snippet ? <p className="truncate text-xs text-muted-foreground">{note.snippet}</p> : null}
            <div className="task-meta">
              {pills && note.client ? <ClientPill slug={note.client.slug} name={note.client.name} color={note.client.color} /> : null}
              {pills && note.project ? <ProjectPill id={note.project.id} name={note.project.name} /> : null}
              {note.task ? <TaskPill task={note.task} /> : null}
              {note.follow_up === 'pending' ? (
                <Link href={`/workflows/meeting/${note.id}/follow-up`} title="Go through this meeting's action items"><Badge variant="warning" className="px-1.5 py-0 text-[11px] font-normal">Follow up</Badge></Link>
              ) : null}
              {note.checks ? <span className="inline-flex items-center gap-1" title="Checklist items ticked"><ListChecks className="size-3" aria-hidden="true" />{checkLabel(note.checks)}</span> : null}
              {deleted ? null : <NoteSyncBadge note={note} quiet />}
              <span className="truncate font-mono">{note.path}</span>
            </div>
          </div>
          <div className="task-meta shrink-0 items-center sm:ml-auto">
            <span>{deleted ? `deleted ${timeAgo(note.deleted_at)}` : `edited ${timeAgo(note.updated_at)}`}</span>
            {deleted ? <RestoreNoteButton id={note.id} title={note.title} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A client's, project's or task's notes, with a button for a new one. `empty` is what it says with none (`null`: nothing, only the heading and the button). */
export function NotesSection({ notes, new: newButton, title = 'Notes', empty = 'No notes yet.' }) {
  return (
    <section className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {newButton}
      </div>
      {notes.length || empty ? <PmNotesList notes={notes} pills={false} empty={empty} /> : null}
    </section>
  );
}
