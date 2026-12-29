'use client';

import Link from 'next/link';
import { Contrast } from 'lucide-react';
import { shortAgo } from '../lib/agent-runs.js';

/** What the AI is working on, under Needs Me's list: nothing is asked of you, so a row only opens its task. */
export default function WorkingList({ working = [] }) {
  if (!working.length) return null;
  return (
    <section aria-labelledby="needs-working" className="grid gap-0.5 border-t border-divider pt-4">
      <h2 id="needs-working" className="px-3 pb-1 text-xs font-semibold text-muted-foreground">AI is working</h2>
      {working.map(({ task, line, since }) => {
        const ago = since ? shortAgo(since) : '';
        return (
          <Link key={task.id} href={`/tasks/${task.id}`} data-list-row className="flex min-h-13 items-center gap-2.5 rounded-lg px-3 py-1 hover:bg-hover">
            <Contrast className="size-4 shrink-0 self-start mt-2 text-warning" aria-hidden="true" />
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-sm">{task.title}</span>
              <span className="truncate text-xs text-muted-foreground" suppressHydrationWarning>{line || (ago && ago !== 'now' ? `for ${ago}` : 'just started')}</span>
            </span>
          </Link>
        );
      })}
    </section>
  );
}
