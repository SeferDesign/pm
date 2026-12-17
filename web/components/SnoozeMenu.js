'use client';

import { CalendarDays, Moon, Sun, Sunrise } from 'lucide-react';
import { formatDate, sourceLabels, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/**
 * Set a task aside until tomorrow, next week or a day you pick, in one click. It leaves Today, plans and Needs Me until then, stays in
 * the lists (dimmed, with a moon), and comes back with a notification. Only pm knows: nothing changes at the task's source.
 * `onSnooze(day)` sets it (`null` wakes it now); `change` is `useTaskChange`'s. `labeled` is a button that says "Snooze" instead of the moon.
 */
export default function SnoozeMenu({ task, onSnooze, labeled = false }) {
  if (task.state === 'done') return null;
  const now = today();
  const sleeping = Boolean(task.snoozed);
  const where = sourceLabels[task.source] || task.source;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {labeled ? (
          <Button type="button" variant="outline" title="Snooze: set aside until a day"><Moon aria-hidden="true" /> Snooze</Button>
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={sleeping ? `Snoozed until ${formatDate(task.follow_up_on)}. Change the snooze` : 'Snooze'}
            title={sleeping ? `Snoozed until ${formatDate(task.follow_up_on)}` : 'Snooze: set aside until a day'}>
            <Moon className={sleeping ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Snooze until… Only in pm: nothing changes in {where}.</DropdownMenuLabel>
        <DropdownMenuGroups groups={[
          [
            <DropdownMenuItem key="tomorrow" onSelect={() => onSnooze(addDays(now, 1))}><Sunrise /> Tomorrow</DropdownMenuItem>,
            <DropdownMenuItem key="week" onSelect={() => onSnooze(nextMonday(now))}><CalendarDays /> Next week</DropdownMenuItem>,
            <DropdownMenuItem key="pick" onSelect={(event) => event.preventDefault()} className="p-0">
              <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
                <CalendarDays aria-hidden="true" /> Pick a day
                <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={addDays(now, 1)} defaultValue={sleeping ? task.follow_up_on : ''}
                  aria-label="Snooze until" onChange={(event) => event.target.value && onSnooze(event.target.value)} />
              </label>
            </DropdownMenuItem>
          ],
          sleeping ? [<DropdownMenuItem key="wake" onSelect={() => onSnooze(null)}><Sun /> Wake now</DropdownMenuItem>] : []
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
