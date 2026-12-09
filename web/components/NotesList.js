import { FileText } from 'lucide-react';
import { notesFileUrl, timeAgo } from '../lib/format.js';

/** The notes files of a client or project, newest first, each opening in the notes app. */
export default function NotesList({ notes, links, who }) {
  if (!notes.path) {
    return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No notes document or folder yet. Choose one in {who}&apos;s settings.</p>;
  }
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        {notes.fallback ? `${who} has no notes of its own, so this is its client's: ` : ''}
        <span className="font-mono text-xs">{notes.path}</span>
        {notes.kind === null ? ' (not found in your notes folder)' : ''}
      </p>
      {notes.files.length ? (
        <ul className="task-list">
          {notes.files.map((file) => (
            <li key={file.file} className="task-row">
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <a href={notesFileUrl(links, file.file)} className="task-title hover:underline">{file.title}</a>
                <div className="task-meta"><span className="font-mono">{file.file}</span></div>
              </div>
              <div className="task-meta shrink-0 sm:ml-auto">
                <span>edited {timeAgo(file.modified)}</span>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No markdown files there.</p>}
    </div>
  );
}
