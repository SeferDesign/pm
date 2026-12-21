'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { labelsOf } from '../lib/format.js';

/** A list of choices, each a checkbox in a label, scrollable when long. */
function Choices({ legend, items, chosen, onToggle, empty }) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      {items.length ? (
        <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-border p-2">
          {items.map((item) => (
            <label key={item.value} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={chosen.includes(item.value)} onChange={() => onToggle(item.value)} className="size-4 accent-primary" />
              <span className="min-w-0 truncate">{item.label}</span>
              {item.hint ? <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span> : null}
            </label>
          ))}
        </div>
      ) : <p className="text-sm text-muted-foreground">{empty}</p>}
    </fieldset>
  );
}

/**
 * The details of a task that lives in pm, which pm itself keeps (the other sources keep their own): its labels, who has it and what blocks
 * it. `onSave({ labels, assignees, blocked_by })` makes the change and returns whether it worked; the dialog closes when it did.
 */
export default function TaskDetailsDialog({ task, open, onOpenChange, onSave }) {
  const [labels, setLabels] = useState((task.labels || []).join(', '));
  const [assignees, setAssignees] = useState(task.assignees || []);
  const [people, setPeople] = useState(null);
  const [candidates, setCandidates] = useState(null);
  const [blockers, setBlockers] = useState([]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiFetch('/people').then((list) => { if (live) setPeople(list); }).catch(() => { if (live) setPeople([]); });
    apiFetch(`/tasks?project=${task.project_id}&source=pm&limit=300`).then((list) => {
      if (!live) return;
      setCandidates(list.filter((item) => item.id !== task.id && item.kind !== 'pr'));
      const held = new Set((task.blocked_by || []).map((blocker) => blocker.id));
      setBlockers(list.filter((item) => held.has(item.external_id)).map((item) => String(item.id)));
    }).catch((failure) => { if (live) setError(failure.message); });
    return () => { live = false; };
  // Only when the dialog opens for a task: a refresh that hands over an equal task must not reset what was just ticked.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task.id, task.project_id]);

  // Everyone pm knows, and anyone already on the task who is not one of them.
  const peopleItems = useMemo(() => {
    const names = [...(people || []).map((person) => person.name), ...assignees.filter((name) => !(people || []).some((person) => person.name === name))];
    return names.map((name) => ({ value: name, label: name, hint: (people || []).find((person) => person.name === name)?.me ? 'you' : null }));
  }, [people, assignees]);
  const taskItems = (candidates || []).map((item) => ({ value: String(item.id), label: item.title, hint: item.external_id }));
  const toggle = (setter) => (value) => setter((now) => (now.includes(value) ? now.filter((item) => item !== value) : [...now, value]));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    const worked = await onSave({ labels: labelsOf(labels), assignees, blocked_by: blockers.map(Number) });
    setSaving(false);
    if (worked) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Labels, assignees and blockers</DialogTitle>
        <DialogDescription>{task.external_id} lives in pm, so pm keeps these. A blocker leaves the list when it is finished.</DialogDescription>
        <form onSubmit={save} className="grid gap-4">
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <label className="grid gap-1.5 text-sm font-medium">
            Labels
            <Input value={labels} onChange={(event) => setLabels(event.target.value)} placeholder="design, urgent" />
          </label>
          <Choices legend="Assigned to" items={peopleItems} chosen={assignees} onToggle={toggle(setAssignees)} empty={people ? 'No one else to choose from.' : 'Loading…'} />
          <Choices legend="Blocked by" items={taskItems} chosen={blockers} onToggle={toggle(setBlockers)} empty={candidates ? 'No other task in this project lives in pm.' : 'Loading…'} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}><Check aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
