'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarArrowDown, CalendarCheck, CalendarDays, Plus, Sunrise } from 'lucide-react';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input } from '@seferdesign/ui';
import CollapsibleSection from './CollapsibleSection.js';
import NewTaskDialog from './NewTaskDialog.js';
import { moveAll, planTask, useTaskDrop } from '../lib/drag.js';
import { today } from '../lib/format.js';
import { addDays, mondayOf } from '../lib/schedule.js';

/** The action on the Overdue heading: every one of them to today, or a day you choose. */
export function MoveOverdue({ tasks }) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [day, setDay] = useState('');
  const move = (to) => moveAll(tasks, to, () => router.refresh());
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="h-7"><CalendarArrowDown aria-hidden="true" /> Move all</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => move(today())}><CalendarCheck aria-hidden="true" /> Today</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => move(addDays(today(), 1))}><Sunrise aria-hidden="true" /> Tomorrow</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => move(addDays(mondayOf(today()), 7))}><CalendarDays aria-hidden="true" /> Next Monday</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setPicking(true)}><CalendarDays aria-hidden="true" /> Pick a day…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {picking ? (
        <Dialog open onOpenChange={setPicking}>
          <DialogContent className="sm:max-w-sm">
            <DialogTitle>Move all to</DialogTitle>
            <DialogDescription className="sr-only">Choose a day</DialogDescription>
            <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); if (!day) return; setPicking(false); move(day); }}>
              <Input type="date" aria-label="Day" value={day} min={today()} onChange={(event) => setDay(event.target.value)} required autoFocus />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setPicking(false)}>Cancel</Button>
                <Button type="submit" disabled={!day}><CalendarArrowDown aria-hidden="true" /> Move</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** The + on a day's heading: a new task due that day. */
export function AddDue({ day, title }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={`New task due ${title}`} title={`New task due ${title}`} onClick={() => setOpen(true)}><Plus aria-hidden="true" /></Button>
      {open ? <NewTaskDialog due={day} open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}

/** One section of a day's list: `day` is what a task dropped on it is planned for, and `late` are the tasks "Move all" moves. */
export default function DaySection({ day = null, late = null, header = true, add = false, children, ...section }) {
  const router = useRouter();
  const onDropTask = day ? (task) => planTask(task, day, () => router.refresh()) : null;
  const drop = useTaskDrop(header ? null : onDropTask);
  if (!header) return <div {...drop} className="drop-target">{children}</div>;
  return (
    <CollapsibleSection {...section} onDropTask={onDropTask} action={late ? <MoveOverdue tasks={late} /> : add && day ? <AddDue day={day} title={section.title} /> : null}>
      {children}
    </CollapsibleSection>
  );
}
