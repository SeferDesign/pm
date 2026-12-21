import { noteSyncMark } from '../lib/notes-sync.js';
import { Badge } from '@seferdesign/ui';

const markVariant = { ok: 'success', warn: 'warning' };

/** Whether a note is on your Mac, waiting for it, or a conflict copy. Nothing when no pm agent has reported. */
export function NoteSyncBadge({ note, quiet = false }) {
  const mark = noteSyncMark(note);
  // In a list the ones in step are the norm, so only the exceptions are marked.
  if (!mark || (quiet && mark.tone === 'ok')) return null;
  return <Badge variant={markVariant[mark.tone]} className="px-1.5 py-0 text-[11px] font-normal" title={mark.title}>{mark.text}</Badge>;
}
