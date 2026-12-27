import { CalendarX2 } from 'lucide-react';
import { dayWord, lateBefore } from '../lib/format.js';

/** Marks a client or project with late work: the oldest late day, in red. Nothing otherwise. */
export default function LateChip({ day }) {
  if (!day || day >= lateBefore()) return null;
  const when = dayWord(day);
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger/10 px-2 py-0.5 text-xs font-medium text-danger" title={`Late since ${when}`}>
      <CalendarX2 className="size-3" aria-hidden="true" /><span className="sr-only">Late since </span>{when}
    </span>
  );
}
