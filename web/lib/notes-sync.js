import { timeAgo } from './format.js';

/**
 * One line on how the notes are doing with the Mac copy (`~/.pm/notes`), from GET /notes/sync: `tone` is ok, warn, bad or
 * idle (nothing to sync with yet).
 */
export function notesSyncLine(status, now = Date.now()) {
  const last = status?.last;
  const waiting = status?.waiting ?? 0;
  if (!status?.agent?.online) {
    return { tone: last ? 'warn' : 'idle', text: last ? `pm agent isn't running on your Mac. Last synced ${timeAgo(last.at, now)}.` : "pm agent isn't running on your Mac, so the notes are not kept there." };
  }
  if (!last) return { tone: 'idle', text: 'pm agent is running and has not synced the notes yet.' };
  if (!last.ok) return { tone: 'bad', text: `The last sync failed ${timeAgo(last.at, now)}: ${last.error}` };
  // A file pm will not take, or that cannot be read, is left out and the rest still syncs.
  const skipped = last.skipped?.length ?? 0;
  if (skipped > 0) return { tone: 'warn', text: `${skipped} ${skipped === 1 ? 'file is' : 'files are'} not syncing: ${last.skipped[0].path}${skipped > 1 ? ` and ${skipped - 1} more` : ''}. The other notes are in step.` };
  if (waiting > 0) return { tone: 'warn', text: `${waiting} ${waiting === 1 ? 'note is' : 'notes are'} waiting for your Mac. Last synced ${timeAgo(last.at, now)}.` };
  return { tone: 'ok', text: `In step with your Mac, ${timeAgo(last.at, now)}.` };
}

/** What a note's own sync mark says, or null when nothing is known (no agent has reported). */
export function noteSyncMark(note) {
  if (note?.conflict_copy) return { tone: 'warn', text: 'Conflict copy', title: 'Your Mac and pm both changed this note. pm kept its version and put yours here. Merge what you need into the original, then delete this one.' };
  if (note?.mac_sync === 'waiting') return { tone: 'warn', text: 'Waiting for Mac', title: 'This version is not in ~/.pm/notes on your Mac yet: pm agent syncs within a few seconds.' };
  if (note?.mac_sync === 'synced') return { tone: 'ok', text: 'On your Mac', title: 'The file in ~/.pm/notes on your Mac has this version.' };
  return null;
}
