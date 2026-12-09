'use client';

import { useState } from 'react';
import { File, Folder } from 'lucide-react';
import { toast } from 'sonner';
import { pickPath } from '../lib/pick.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/**
 * A notes document or folder, relative to the notes folder. Two Finder buttons (through pm agent) fill it in; typing
 * works too. `value` is the relative path.
 */
export default function NotesPathField({ id, value, onChange, notesRoot, who, placeholder = 'Globex.md or Clients/Globex' }) {
  const [busy, setBusy] = useState(false);

  async function choose(kind) {
    if (!notesRoot) {
      toast.error('No notes folder is set (NOTES_DIR)');
      return;
    }
    setBusy(true);
    const path = await pickPath({
      kind, prompt: `Choose the notes ${kind === 'file' ? 'document' : 'folder'} for ${who || 'this'}`, start: notesRoot,
      extensions: kind === 'file' ? ['md', 'markdown'] : undefined
    });
    setBusy(false);
    if (!path) return;
    const root = notesRoot.replace(/\/+$/, '');
    if (path !== root && !path.startsWith(`${root}/`)) {
      toast.error('Choose something inside your notes folder', { description: root });
      return;
    }
    onChange(path === root ? '' : path.slice(root.length + 1));
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Input id={id} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className="min-w-48 flex-1 font-mono text-xs" />
      <Button type="button" variant="outline" disabled={busy} onClick={() => choose('file')}><File aria-hidden="true" /> Document…</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={() => choose('folder')}><Folder aria-hidden="true" /> Folder…</Button>
    </div>
  );
}
