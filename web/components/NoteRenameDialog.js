'use client';

import { useEffect, useState } from 'react';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/**
 * A note's file name. The title shown is the text's first heading, so this starts from it: a note begun as "Untitled" and then headed
 * "Call with Dana" is renamed to match in one step. `onRename(name)` answers whether it worked.
 */
export default function NoteRenameDialog({ note, open, onOpenChange, onRename }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setName(note.title); }, [open, note.title]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    const done = await onRename(name.trim());
    setBusy(false);
    if (done) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Rename note</DialogTitle>
        <DialogDescription>Changes the file name in ~/.pm/notes. The note keeps its client, project and task.</DialogDescription>
        <form className="grid gap-3" onSubmit={submit}>
          <label className="grid gap-1 text-sm">
            <span className="form-label">File name</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={80} />
          </label>
          <p className="truncate font-mono text-xs text-muted-foreground" title={note.path}>Now: {note.path}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? 'Renaming…' : 'Rename'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
