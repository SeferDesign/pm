'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/** Starts a note (tied to the task, project or client given, else standalone) and opens it. */
export default function NewNoteButton({ client = null, project = null, task = null, size = 'sm', variant = 'outline' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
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
    <>
      <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}><Plus aria-hidden="true" /> New note</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>New note</DialogTitle>
          <DialogDescription>Written in Markdown. pm agent keeps a copy in ~/.pm/notes on your Mac too.</DialogDescription>
          <form className="grid gap-3" onSubmit={create}>
            <label className="grid gap-1 text-sm">
              <span className="form-label">Title</span>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus maxLength={80} placeholder="Untitled" />
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Starting…' : 'Start note'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
