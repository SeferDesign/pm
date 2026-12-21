'use client';

import { useEffect, useState } from 'react';
import { CornerDownRight } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { RichSelect } from '@seferdesign/ui';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

/**
 * Make a task a subtask of another. The source keeps subtasks with their parent, so only the open tasks of the same source and
 * project are offered. `onChoose(parentId)` makes the change and returns whether it worked.
 */
export default function ParentDialog({ task, open, onOpenChange, onChoose }) {
  const [tasks, setTasks] = useState(null);
  const [chosen, setChosen] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiFetch(`/tasks?project=${task.project_id}&source=${task.source}&limit=300`).then((list) => { if (live) setTasks(list); }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [open, task.project_id, task.source]);

  // Not itself, and not a pull request. (The server also refuses a task's own subtasks.)
  const options = (tasks || []).filter((item) => item.id !== task.id && item.kind !== 'pr').map((item) => ({
    value: String(item.id),
    label: item.title,
    description: item.external_id,
    icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} className="size-3.5" />
  }));

  async function choose() {
    setSaving(true);
    const worked = await onChoose(Number(chosen));
    setSaving(false);
    if (worked) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Make a subtask of…</DialogTitle>
        <DialogDescription>
          {task.external_id} becomes a subtask in {sourceLabels[task.source] || task.source} too. Only open tasks of the same project are listed.
        </DialogDescription>
        {error ? <p className="text-sm text-danger" role="alert">{error}</p> : null}
        <RichSelect aria-label="Parent task" value={chosen} onValueChange={setChosen} options={options}
          placeholder={tasks ? (options.length ? 'Choose a task' : 'No other open task in this project') : 'Loading…'} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={!chosen || saving} onClick={choose}><CornerDownRight aria-hidden="true" /> {saving ? 'Saving…' : 'Make subtask'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
