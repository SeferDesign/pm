'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/** The question before a note is started (tied to the task, project or client given, else standalone): its title. It opens the note. */
export function NewNoteDialog({ client = null, project = null, task = null, open, onOpenChange }) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  async function create(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const note = await apiFetch('/notes/pm', { method: 'POST', body: { title: title.trim() || 'Untitled', ...(task ? { task } : project ? { project } : client ? { client } : {}) } });
      router.push(`/notes/${note.id}`);
    } catch (failure) {
      toast.error(failure.message);
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>New note</DialogTitle>
        <DialogDescription>pm agent keeps a copy in ~/.pm/notes on your Mac too.</DialogDescription>
        <form className="grid gap-3" onSubmit={create}>
          <label className="grid gap-1 text-sm">
            <span className="form-label">Title</span>
            <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={80} placeholder="Untitled" />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Starting…' : 'Start note'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Starts a note (tied to the task, project or client given, else standalone) and opens it. `iconOnly` is a small quiet plus, for a section that already has notes. */
export default function NewNoteButton({ client = null, project = null, task = null, size = 'sm', variant = 'outline', iconOnly = false }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {iconOnly
        ? <Button type="button" size="icon" variant="ghost" className="size-8 text-muted-foreground" onClick={() => setOpen(true)} title="New note" aria-label="New note"><Plus aria-hidden="true" /></Button>
        : <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}><Plus aria-hidden="true" /> New note</Button>}
      {open ? <NewNoteDialog client={client} project={project} task={task} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
