'use client';

import { useState } from 'react';
import { Hourglass } from 'lucide-react';
import { addDays, nextMonday } from '../lib/schedule.js';
import { plural, today } from '../lib/format.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/**
 * Mark a task as waiting: on whom (optional) and the day to follow up (optional). It leaves your schedule until that day.
 * `onSave({ waiting_on, follow_up_on })` makes the change and returns whether it worked. Also edits a task that is already waiting.
 * `count` (a bulk change: `task` is then only a stand-in) says how many tasks are marked.
 */
export default function WaitingDialog({ task, open, onOpenChange, onSave, count = 0 }) {
  const now = today();
  const [who, setWho] = useState(task.hold === 'waiting' ? task.hold_note || '' : '');
  const [day, setDay] = useState(task.hold === 'waiting' ? task.follow_up_on || '' : '');
  const [saving, setSaving] = useState(false);
  const quick = [['Tomorrow', addDays(now, 1)], ['In 3 days', addDays(now, 3)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    const worked = await onSave({ waiting_on: who.trim() || null, follow_up_on: day || null });
    setSaving(false);
    if (worked) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{count ? `Mark ${plural(count, 'task')} as waiting` : task.hold === 'waiting' ? 'Waiting on…' : 'Mark as waiting'}</DialogTitle>
        <DialogDescription>
          Waiting means the next move is someone else's. The task leaves Today and your plans until the follow-up day, and comes back then with a reminder.
        </DialogDescription>
        <form onSubmit={save} className="grid gap-4">
          <label className="grid gap-1.5 text-sm font-medium">
            Waiting on
            <Input value={who} onChange={(event) => setWho(event.target.value)} placeholder="Dana at Acme (optional)" maxLength={255} />
          </label>
          <div className="grid gap-1.5">
            <label htmlFor="follow-up-day" className="text-sm font-medium">Follow up on</label>
            <div className="flex flex-wrap items-center gap-2">
              {quick.map(([label, value]) => (
                <Button key={label} type="button" size="sm" variant={day === value ? 'default' : 'outline'} onClick={() => setDay(value)}>{label}</Button>
              ))}
              <Input id="follow-up-day" type="date" value={day} min={now} onChange={(event) => setDay(event.target.value)} className="w-40" />
              {day ? <Button type="button" size="sm" variant="ghost" onClick={() => setDay('')}>No day</Button> : null}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}><Hourglass aria-hidden="true" /> {saving ? 'Saving…' : 'Mark as waiting'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
