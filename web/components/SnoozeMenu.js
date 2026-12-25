'use client';

import { Armchair, CalendarClock, CalendarDays, Clock, Moon, Sun, Sunrise, Sunset, Timer } from 'lucide-react';
import { useState } from 'react';
import { formatDate, formatMoment, shortDay, sourceLabels, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { inputOfMoment, momentNote, momentOfInput, morningHour, snoozeChoices, snoozeUntil } from '../lib/snooze.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Button } from '@seferdesign/ui';

const choiceIcons = { hour: Clock, later: Timer, evening: Sunset, tomorrow: Sunrise, weekend: Armchair, week: CalendarDays };

/** When a snoozed thing comes back, as words: a moment with its time ("Thu, Dec 17, 6:00 PM"), or only a day ("Dec 20, 2026"). */
export const snoozedUntilText = (day, at) => (at ? formatMoment(at) : formatDate(day));

/** The same, shorter, for a badge: "Dec 19, 9:00 AM" (a moment in another year says the year). */
export function snoozedUntilBrief(day, at) {
  if (!at) return shortDay(day);
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return shortDay(day);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), hour: 'numeric', minute: '2-digit', timeZone: process.env.NEXT_PUBLIC_TIMEZONE || undefined }).format(date);
}

/** Whether a snooze has ended: its moment has come, or (with no time) its day. */
export const snoozeOver = (day, at) => (at ? Date.parse(at) <= Date.now() : Boolean(day) && day <= today());

/** The choices of a snooze, as menu items: for a menu of its own (`SnoozeDropdown`) or a submenu of a task's More menu. `onPickTime` asks for a picker. */
export function SnoozeItems({ hint, sleeping = false, onSnooze, onPickTime, timeless = false }) {
  const now = new Date();
  const day = today();
  const choices = timeless
    ? [{ key: 'tomorrow', label: 'Tomorrow', note: '', pick: () => onSnooze(addDays(day, 1)) }, { key: 'week', label: 'Next week', note: '', pick: () => onSnooze(nextMonday(day)) }]
    : snoozeChoices(now).map((choice) => ({ key: choice.key, label: choice.label, note: momentNote(choice.at, now), pick: () => { const until = snoozeUntil(choice.at); onSnooze(until.day, until.at); } }));
  return (
    <>
      <DropdownMenuLabel className="max-w-64 text-xs font-normal text-muted-foreground">{hint}</DropdownMenuLabel>
      <DropdownMenuGroups groups={[
        [
          ...choices.map((choice) => {
            const Icon = choiceIcons[choice.key] || CalendarDays;
            return (
              <DropdownMenuItem key={choice.key} onSelect={choice.pick}>
                <Icon /> {choice.label}{choice.note ? <span className="ml-auto pl-6 text-xs text-muted-foreground">{choice.note}</span> : null}
              </DropdownMenuItem>
            );
          }),
          <DropdownMenuItem key="pick" onSelect={onPickTime}><CalendarClock /> {timeless ? 'Pick a day…' : 'Pick a date and time…'}</DropdownMenuItem>
        ],
        sleeping ? [<DropdownMenuItem key="wake" onSelect={() => onSnooze(null)}><Sun /> Wake now</DropdownMenuItem>] : []
      ]} />
    </>
  );
}

/**
 * The choices of a snooze (SDC-255), under a trigger the caller draws: in an hour, later today, this evening, tomorrow morning, this weekend, next week, and
 * a date and time to pick; Wake now when it is asleep. `onSnooze(day, at)` sets it (`at` is the moment, ISO 8601; `day` is its day where you are) and
 * `onSnooze(null)` wakes it. `timeless` offers days only (Tomorrow, Next week, a day to pick), where a time makes no sense. `current` is where the pick starts.
 */
export function SnoozeDropdown({ children, hint, sleeping = false, current = null, onSnooze, timeless = false }) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <SnoozeItems hint={hint} sleeping={sleeping} onSnooze={onSnooze} onPickTime={() => setPicking(true)} timeless={timeless} />
        </DropdownMenuContent>
      </DropdownMenu>
      {picking ? <SnoozePicker timeless={timeless} current={current} onClose={() => setPicking(false)} onSnooze={onSnooze} /> : null}
    </>
  );
}

/** The date (and time) to snooze until, when none of the choices is it. A time starts at nine in the morning. */
export function SnoozePicker({ timeless, current, onClose, onSnooze }) {
  const now = new Date();
  const tomorrow = addDays(today(), 1);
  const start = current && !timeless && Date.parse(current) > now.getTime() ? inputOfMoment(new Date(current)) : `${tomorrow}T${String(morningHour).padStart(2, '0')}:00`;
  const [value, setValue] = useState(timeless ? (current && current > today() ? current : tomorrow) : start);
  const moment = timeless ? null : momentOfInput(value);
  const valid = timeless ? Boolean(value) && value > today() : Boolean(moment) && moment.getTime() > now.getTime();
  function save(event) {
    event.preventDefault();
    if (!valid) return;
    onClose();
    if (timeless) onSnooze(value);
    else { const until = snoozeUntil(moment); onSnooze(until.day, until.at); }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogTitle>{timeless ? 'Snooze until a day' : 'Snooze until a date and time'}</DialogTitle>
        <DialogDescription>It comes back {timeless ? 'when that day starts' : 'at that time'}. Only in pm: nothing changes where it came from.</DialogDescription>
        <form onSubmit={save} className="grid gap-4">
          <label className="grid gap-1.5 text-sm font-medium">
            {timeless ? 'Day' : 'Date and time'}
            <input type={timeless ? 'date' : 'datetime-local'} value={value} onChange={(event) => setValue(event.target.value)} min={timeless ? addDays(today(), 1) : inputOfMoment(now)} required
              className="h-9 rounded-md border border-input bg-transparent px-2 text-sm font-normal" />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!valid}><Moon aria-hidden="true" /> Snooze</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Set a task aside until a time or a day, in one click. It leaves Today, plans and Needs Me until then, stays in the lists (dimmed, with a moon), and comes
 * back with a notification. Only pm knows: nothing changes at the task's source. `onSnooze(day, at)` sets it (`null` wakes it now). `labeled` is a button that
 * says "Snooze" instead of the moon. `timeless` is for a follow-up day, where a time makes no sense.
 */
export default function SnoozeMenu({ task, onSnooze, labeled = false, timeless = false, buttonProps = {} }) {
  if (task.state === 'done') return null;
  const sleeping = Boolean(task.snoozed);
  const where = sourceLabels[task.source] || task.source;
  const until = snoozedUntilText(task.follow_up_on, task.snoozed_until);
  return (
    <SnoozeDropdown sleeping={sleeping} onSnooze={onSnooze} timeless={timeless} current={timeless ? task.follow_up_on : task.snoozed_until}
      hint={`Snooze until… Only in pm: nothing changes in ${where}.`}>
      {labeled ? (
        <Button {...buttonProps} type="button" variant="outline" title="Snooze: set aside until a time or a day"><Moon aria-hidden="true" /> Snooze</Button>
      ) : (
        <Button {...buttonProps} type="button" variant="ghost" size="icon" className="size-8" aria-label={sleeping ? `Snoozed until ${until}. Change the snooze` : 'Snooze'}
          title={sleeping ? `Snoozed until ${until}` : 'Snooze: set aside until a time or a day'}>
          <Moon className={sleeping ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
        </Button>
      )}
    </SnoozeDropdown>
  );
}
