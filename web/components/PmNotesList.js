import Link from 'next/link';
import { ListChecks } from 'lucide-react';
import { checkLabel } from '../lib/checklist.js';
import { shortDay, timeAgo } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import { NoteSyncBadge } from './NoteSyncBadge.js';
import NoteRow from './NoteRow.js';
import RestoreNoteButton from './RestoreNoteButton.js';
import { Badge, badgeVariants, Empty, EmptyDescription } from '@seferdesign/ui';

const pill = `${badgeVariants({ variant: 'outline' })} px-1.5 py-0 text-[11px] font-normal text-muted-foreground hover:text-foreground`;

/** The task a note is tied to, as a pill: its source's logo and key, linking to the task. */
export function TaskPill({ task }) {
  return <Link href={`/tasks/${task.id}`} className={pill} title={task.title}><BrandIcon source={task.source} className="size-3" />{task.external_id}</Link>;
}

/**
 * Notes, newest first, each opening in the editor. A row is its title, one line of its text and what it is tied to. `pills` shows each one's client and project; its task is always shown
 * (a project's Notes tab lists its tasks' notes too).
 */
export default function PmNotesList({ notes, pills = true, empty = 'No notes yet.', action = null, deleted = false, compact = false, selected = null, search = '' }) {
  if (!notes.length) return <Empty className="flex-none border px-4 py-6 md:px-4 md:py-6"><EmptyDescription>{empty}</EmptyDescription>{action}</Empty>;
  if (compact && !deleted) {
    return (
      <ul className="grid gap-0.5">
        {notes.map((note) => {
          const current = String(note.id) === String(selected);
          const about = [shortDay(note.updated_at.slice(0, 10)), note.project?.name ?? note.client?.name ?? note.task?.external_id].filter(Boolean).join(', ');
          return (
            <NoteRow key={note.id} note={note} className={`relative grid rounded-lg px-3 py-2 ${current ? 'bg-selected' : 'hover:bg-hover'}`}>
              <Link href={`/notes/${note.id}${search ? `?${search}` : ''}`} data-list-open aria-current={current || undefined} className="truncate text-sm after:absolute after:inset-0 after:rounded-lg">{note.title}</Link>
              <span className="truncate text-xs text-muted-foreground">{about}</span>
            </NoteRow>
          );
        })}
      </ul>
    );
  }
  return (
    <ul className="task-list">
      {notes.map((note) => {
        // A deleted note has nothing to open or act on but Restore.
        const Row = deleted ? 'li' : NoteRow;
        return (
        <Row key={note.id} {...(deleted ? { className: 'task-row' } : { note })}>
          <div className="min-w-0 flex-1">
            {deleted ? <span className="task-title">{note.title}</span> : <Link href={`/notes/${note.id}`} data-list-open className="task-title hover:underline">{note.title}</Link>}
            {note.snippet ? <p className="truncate text-xs text-muted-foreground">{note.snippet}</p> : null}
            <div className="task-meta">
              {pills && note.client ? <ClientPill slug={note.client.slug} name={note.client.name} short={note.client.abbreviation} color={note.client.color} /> : null}
              {pills && note.project ? <ProjectPill id={note.project.id} name={note.project.name} /> : null}
              {note.task ? <TaskPill task={note.task} /> : null}
              {note.follow_up === 'pending' ? (
                <Link href={`/workflows/meeting/${note.id}/follow-up`} title="Go through this meeting's action items"><Badge variant="warning" className="px-1.5 py-0 text-[11px] font-normal">Follow up</Badge></Link>
              ) : null}
              {note.checks && note.follow_up ? <Link href={`/workflows/meeting/${note.id}/follow-up`} className="inline-flex items-center gap-1 hover:text-foreground" title="Follow up: checklist items ticked"><ListChecks className="size-3" aria-hidden="true" />{checkLabel(note.checks)}</Link>
                : note.checks ? <span className="inline-flex items-center gap-1" title="Checklist items ticked"><ListChecks className="size-3" aria-hidden="true" />{checkLabel(note.checks)}</span> : null}
              {deleted ? null : <NoteSyncBadge note={note} quiet />}
            </div>
          </div>
          {deleted ? (
            <div className="task-meta shrink-0 items-center sm:ml-auto">
              <span>deleted {timeAgo(note.deleted_at)}</span>
              <RestoreNoteButton id={note.id} title={note.title} />
            </div>
          ) : null}
        </Row>
        );
      })}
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
