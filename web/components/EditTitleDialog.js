'use client';

import { useState } from 'react';
import { Check } from 'lucide-react';
import { cleanTitle } from '../lib/format.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/**
 * Change a task's title at its source. Save is only offered for a title that is different and not empty; `onSave(title)` makes
 * the change and returns whether it worked, and the dialog closes when it did.
 */
export default function EditTitleDialog({ task, open, onOpenChange, onSave }) {
  const [draft, setDraft] = useState(task.title);
  const [saving, setSaving] = useState(false);
  const next = cleanTitle(draft);
  const changed = Boolean(next) && next !== task.title;

  async function save(event) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    const worked = await onSave(next);
    setSaving(false);
    if (worked) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Edit title</DialogTitle>
        <DialogDescription>{task.external_id} is renamed at its source too.</DialogDescription>
        <form onSubmit={save} className="grid gap-4">
          <Input aria-label="Title" value={draft} onChange={(event) => setDraft(event.target.value)} autoFocus onFocus={(event) => event.target.select()} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!changed || saving}><Check aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
