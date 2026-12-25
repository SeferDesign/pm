'use client';

import { CalendarCheck, CalendarClock, CalendarDays, CalendarPlus, ChevronDown, Sunrise, X } from 'lucide-react';
import { useState } from 'react';
import { dayWord, taskDates, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';

/** The look of a field on a task's own page that opens a menu: the name, its value and a chevron, so it reads as something to change. */
function FieldButton({ label, value, tone, empty, title, bare = false, ...props }) {
  const tones = { warning: 'border-warning/50 bg-warning-soft text-warning hover:bg-warning-soft', danger: 'border-danger/50 bg-danger-soft text-danger hover:bg-danger-soft' };
  // `bare` (a row of the properties list, which names the field itself): no outline and no name, only the value and the chevron.
  if (bare) {
    return (
      <Button type="button" variant="ghost" size="sm" title={title} className={`-ml-2 h-7 px-2 ${empty ? 'text-muted-foreground' : tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : ''}`} {...props}>
        <span className="font-normal">{value}</span>
        <ChevronDown className="opacity-60" aria-hidden="true" />
      </Button>
    );
  }
  return (
    <Button type="button" variant="outline" size="sm" title={title} className={empty ? 'border-dashed text-muted-foreground' : tones[tone]} {...props}>
      <span className={tone ? 'font-normal opacity-80' : 'font-normal text-muted-foreground'}>{label}</span>
      <span className="font-medium">{value}</span>
      <ChevronDown className="opacity-60" aria-hidden="true" />
    </Button>
  );
}

/** The days a task can be planned for, as menu items. */
export function PlanItems({ task, onPlan }) {
  const now = today();
  const options = [['Today', now, CalendarCheck], ['Tomorrow', addDays(now, 1), Sunrise], ['Next Monday', nextMonday(now), CalendarDays], ['In a week', addDays(now, 7), CalendarDays]];
  return (
    <DropdownMenuGroups groups={[[
      ...options.map(([label, day, Icon]) => <DropdownMenuItem key={label} onSelect={() => onPlan(day)}><Icon /> {label}</DropdownMenuItem>),
      <DropdownMenuItem key="pick" onSelect={(event) => { event.preventDefault(); }} className="p-0">
        <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" /> Pick a day
          <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={now} defaultValue={task.planned_for || ''}
            onChange={(event) => event.target.value && onPlan(event.target.value)} />
        </label>
      </DropdownMenuItem>
    ], [task.planned_for ? <DropdownMenuItem key="clear" onSelect={() => onPlan(null)}><X /> Clear the plan</DropdownMenuItem> : null]]} />
  );
}

/** Plan a task for a day (pm keeps it; nothing changes at the source), or take it off the plan. `withDate` (a task's own page) shows the day as a field. */
export function PlanMenu({ task, onPlan, withDate = false, bare = false, dataKey }) {
  const now = today();
  const missed = Boolean(task.planned_for) && task.planned_for < now && task.state !== 'done';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {withDate ? (
          <FieldButton bare={bare} label="Planned" value={task.planned_for ? `${dayWord(task.planned_for)}` : 'Not planned'} empty={!task.planned_for} tone={missed ? 'danger' : undefined}
            aria-label={task.planned_for ? `Planned for ${task.planned_for}. Change the plan` : 'Plan for a day'} title="Plan this task for a day (only in pm)" />
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" data-key={dataKey} aria-label="Plan for a day" title={task.planned_for ? `Planned for ${task.planned_for}` : 'Plan for a day'}>
            <CalendarPlus className={task.planned_for ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <PlanItems task={task} onPlan={onPlan} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The due dates a task can be given, as menu items. */
export function DueItems({ task, onChange }) {
  const now = today();
  const options = [['Today', now, CalendarCheck], ['Tomorrow', addDays(now, 1), Sunrise], ['Next Monday', nextMonday(now), CalendarDays], ['In a week', addDays(now, 7), CalendarDays]];
  return (
    <DropdownMenuGroups groups={[[
      ...options.map(([label, day, Icon]) => <DropdownMenuItem key={label} onSelect={() => onChange(day)}><Icon /> {label}</DropdownMenuItem>),
      <DropdownMenuItem key="pick" onSelect={(event) => { event.preventDefault(); }} className="p-0">
        <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" /> Pick a day
          <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" defaultValue={task.due_date || ''} aria-label="Due date"
            onChange={(event) => event.target.value && onChange(event.target.value)} />
        </label>
      </DropdownMenuItem>
    ], [task.due_date ? <DropdownMenuItem key="clear" onSelect={() => onChange(null)}><X /> Remove the due date</DropdownMenuItem> : null]]} />
  );
}

/**
 * Change a task's due date at its source (ClickUp, Linear or Jira), or clear it. `withDate` (a task's own page) shows the day
 * as a field with a chevron ("Due today"): amber on the day, red once late, dashed when there is none.
 */
export function DueMenu({ task, onChange, withDate = false, bare = false, dataKey }) {
  const now = today();
  const overdue = taskDates(task).some((date) => date.kind === 'overdue');
  const dueToday = task.due_date === now && task.state !== 'done';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {withDate ? (
          <FieldButton bare={bare} data-key={dataKey} label="Due" value={task.due_date ? `${dayWord(task.due_date)}` : 'No due date'} empty={!task.due_date} tone={overdue ? 'danger' : dueToday ? 'warning' : undefined}
            aria-label={task.due_date ? `Due ${task.due_date}. Change the due date` : 'Set a due date'} title="Change or remove the due date" />
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" data-key={dataKey} aria-label="Change the due date" title={task.due_date ? `Due ${task.due_date}` : 'Set a due date'}>
            <CalendarClock className={task.due_date ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DueItems task={task} onChange={onChange} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A choice that opens in place, inside a phone's More menu (hidden from tablet width up, where a row has the button for it). A submenu
 * opens beside its menu, and a phone has no room there.
 */
export function PhoneMenuSection({ icon, label, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="md:hidden">
      <DropdownMenuItem aria-expanded={open} onSelect={(event) => { event.preventDefault(); setOpen(!open); }}>
        {icon} {label}<ChevronDown className={`ml-auto motion-safe:transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
      </DropdownMenuItem>
      {open ? <div className="pl-6">{children}</div> : null}
    </div>
  );
}
