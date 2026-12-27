'use client';

import { useRowKeys } from '../lib/row-keys.js';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Link2, ListChecks, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ContextMenu, DropdownMenuItem } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import NoteRenameDialog from './NoteRenameDialog.js';

/** A note's row in a list: its right-click menu, ⌫ to delete it (restorable for 30 days), ↑ and ↓ to move and Return to open. */
export default function NoteRow({ note, className = 'task-row', children }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);

  async function remove() {
    try {
      const current = await apiFetch(`/notes/pm/${note.id}`);
      await apiFetch(`/notes/pm/${note.id}?base_version=${current.version}`, { method: 'DELETE' });
      toast.success(`Deleted “${note.title}”`, { action: { label: 'Undo', onClick: () => apiFetch(`/notes/pm/${note.id}/restore`, { method: 'POST' }).then(() => router.refresh(), (error) => toast.error('Could not restore the note', { description: error.message })) } });
      router.refresh();
    } catch (error) {
      toast.error('Could not delete the note', { description: error.message });
    }
  }

  async function rename(name) {
    try {
      const current = await apiFetch(`/notes/pm/${note.id}`);
      await apiFetch(`/notes/pm/${note.id}`, { method: 'PUT', body: { name, content: current.content, base_version: current.version } });
      router.refresh();
      return true;
    } catch (error) {
      toast.error('Could not rename the note', { description: error.message });
      return false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/notes/${note.id}`);
      toast.success('Copied');
    } catch (error) {
      toast.error('Could not copy', { description: error.message });
    }
  }

  const row = useRef(null);
  useRowKeys(row, (event) => { if (event.target === row.current && event.key === 'Backspace') { event.preventDefault(); remove(); } });

  return (
    <>
      <ContextMenu groups={() => [
        [
          note.follow_up ? <DropdownMenuItem key="follow" asChild><Link href={`/workflows/meeting/${note.id}/follow-up`}><ListChecks aria-hidden="true" /> Follow up</Link></DropdownMenuItem> : null,
          <DropdownMenuItem key="rename" onSelect={() => setRenaming(true)}><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>,
          <DropdownMenuItem key="copy" onSelect={copy}><Link2 aria-hidden="true" /> Copy link</DropdownMenuItem>
        ],
        [<DropdownMenuItem key="delete" variant="destructive" onSelect={remove}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>]
      ]}>
        <li ref={row} className={className} data-list-row tabIndex={-1}>{children}</li>
      </ContextMenu>
      {renaming ? <NoteRenameDialog note={note} open={renaming} onOpenChange={setRenaming} onRename={rename} /> : null}
    </>
  );
}
