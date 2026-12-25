'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CirclePause, Clipboard, NotebookPen, Pencil, Play, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { ContextMenu, DropdownMenuItem } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import NewTaskDialog from './NewTaskDialog.js';
import { useStartNote } from './NewNoteButton.js';
import { SummaryDialog } from './SummaryPanel.js';

/** A client's row in the list, with its right-click menu. ↑ and ↓ move to it and Return opens it. */
export default function ClientRow({ client, children }) {
  const router = useRouter();
  const [open, setOpen] = useState(null);
  const [startNote] = useStartNote({ client: client.slug });
  const paused = client.status === 'paused' || Boolean(client.pause);

  async function resume() {
    try {
      if (client.pause) await apiFetch(`/workflows/client-pause/${encodeURIComponent(client.slug)}/resume`, { method: 'POST', body: { reopen: [] } });
      else await apiFetch(`/clients/${client.slug}`, { method: 'PATCH', body: { status: 'active' } });
      toast.success(`Resumed ${client.name}`);
      router.refresh();
    } catch (error) {
      toast.error('Could not resume', { description: error.message });
    }
  }

  return (
    <>
      <ContextMenu groups={() => [
        [
          <DropdownMenuItem key="task" onSelect={() => setOpen('task')}><Plus aria-hidden="true" /> New task</DropdownMenuItem>,
          <DropdownMenuItem key="note" onSelect={startNote}><NotebookPen aria-hidden="true" /> New note</DropdownMenuItem>,
          <DropdownMenuItem key="summary" onSelect={() => setOpen('summary')}><Clipboard aria-hidden="true" /> Copy weekly summary…</DropdownMenuItem>
        ],
        [
          <DropdownMenuItem key="edit" asChild><Link href={`/clients/${client.slug}?tab=settings`}><Pencil aria-hidden="true" /> Edit</Link></DropdownMenuItem>,
          paused ? <DropdownMenuItem key="resume" onSelect={resume}><Play aria-hidden="true" /> Resume</DropdownMenuItem> : null,
          <DropdownMenuItem key="pause" asChild><Link href={`/workflows/client-pause?client=${client.slug}`}><CirclePause aria-hidden="true" /> Hand off or pause</Link></DropdownMenuItem>
        ]
      ]}>
        <li data-list-row tabIndex={-1} className="relative flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 outline-none hover:bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50">{children}</li>
      </ContextMenu>
      {open === 'task' ? <NewTaskDialog client={{ slug: client.slug }} open onOpenChange={(next) => !next && setOpen(null)} /> : null}
      {open === 'summary' ? <SummaryDialog client={client.slug} name={client.name} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
