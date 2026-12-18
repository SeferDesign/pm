'use client';

import { CalendarDays, Moon, Sun, Sunrise } from 'lucide-react';
import { formatDate, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/**
 * Set an email aside until tomorrow, next week or a day you pick (SDC-255). It leaves Needs Me until then, and comes back that day, or sooner if
 * someone writes in it. Gmail's own snooze is not in its API, so this is pm's: the email stays in your Gmail inbox. `onSnooze(day)` sets it
 * (`null` wakes it now). `labeled` is a button that says "Snooze" instead of the moon.
 */
export default function EmailSnoozeMenu({ email, onSnooze, labeled = false, size = 'sm', disabled = false }) {
  const now = today();
  const sleeping = Boolean(email.snoozed_until) && !email.woke;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {labeled ? (
          <Button type="button" variant="outline" size={size} disabled={disabled} title="Snooze: set aside until a day"><Moon aria-hidden="true" /> Snooze</Button>
        ) : (
          <Button type="button" variant="ghost" size="icon" className="size-8" disabled={disabled} aria-label={sleeping ? `Snoozed until ${formatDate(email.snoozed_until)}. Change the snooze` : `Snooze ${email.subject}`}
            title={sleeping ? `Snoozed until ${formatDate(email.snoozed_until)}` : 'Snooze: set aside until a day'}>
            <Moon className={sleeping ? 'text-info' : 'text-muted-foreground'} aria-hidden="true" />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Snooze until… Only in pm: it stays in your Gmail inbox.</DropdownMenuLabel>
        <DropdownMenuGroups groups={[
          [
            <DropdownMenuItem key="tomorrow" onSelect={() => onSnooze(addDays(now, 1))}><Sunrise /> Tomorrow</DropdownMenuItem>,
            <DropdownMenuItem key="week" onSelect={() => onSnooze(nextMonday(now))}><CalendarDays /> Next week</DropdownMenuItem>,
            <DropdownMenuItem key="pick" onSelect={(event) => event.preventDefault()} className="p-0">
              <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
                <CalendarDays aria-hidden="true" /> Pick a day
                <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={addDays(now, 1)} defaultValue={sleeping ? email.snoozed_until : ''}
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
