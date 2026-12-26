'use client';

import { useState } from 'react';
import { Hourglass, Pencil, Play } from 'lucide-react';
import { canChangeStatus, plural, shortDay, today } from '../lib/format.js';
import WaitingDialog from './WaitingDialog.js';
import { Button } from '@seferdesign/ui';

/** Under a waiting task's title, hard to miss: who it waits on, for how long and when to follow up (red once the day has come). */
export default function WaitingBanner({ task, change }) {
  const [editing, setEditing] = useState(false);
  // Calendar days, as the Apple app counts them.
  const midnight = (value) => new Date(value).setHours(0, 0, 0, 0);
  const days = task.hold_since ? Math.round((midnight(Date.now()) - midnight(task.hold_since)) / 86_400_000) : null;
  const since = days === null ? null : days <= 0 ? 'today' : plural(days, 'day');
  const due = task.follow_up_on && task.follow_up_on <= today();
  const facts = [since, due ? 'follow up now' : task.follow_up_on && `follow up ${shortDay(task.follow_up_on)}`].filter(Boolean).join(', ');
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border p-3 ${due ? 'border-danger/55 bg-danger/10' : 'border-warning/55 bg-warning/10'}`} data-testid="waiting-banner">
      <Hourglass className={`size-5 shrink-0 ${due ? 'text-danger' : 'text-warning'}`} aria-hidden="true" />
      <div className="min-w-40 flex-1">
        <p className="font-semibold" style={{ overflowWrap: 'anywhere' }}>{task.hold_note ? `Waiting on ${task.hold_note}` : 'Waiting'}</p>
        {facts ? <p className={`text-sm ${due ? 'text-danger' : 'text-muted-foreground'}`}>{facts}</p> : null}
      </div>
      {canChangeStatus(task) ? (
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => change({ status: 'in_progress' })}><Play aria-hidden="true" /> Back to work</Button>
        </div>
      ) : null}
      {editing ? <WaitingDialog task={task} open={editing} onOpenChange={setEditing} onSave={(fields) => change({ status: 'waiting', ...fields })} /> : null}
    </div>
  );
}
