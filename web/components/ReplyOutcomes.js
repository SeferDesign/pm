'use client';

import { CheckCheck, ChevronDown, Hourglass } from 'lucide-react';
import { toast } from 'sonner';
import { formatDate, today } from '../lib/format.js';
import { addDays } from '../lib/schedule.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/** How long "Wait again" waits, in days: one tap waits the first; the menu offers the others. */
export const waitChoices = [[3, '3 days'], [1, '1 day'], [7, 'a week']];

/**
 * What to do with a reply to something you were waiting on, in one tap: **Handled** (you dealt with it, back to work) or **Wait again**
 * (still waiting, and follow up in N days; the reply stops being new). Only a waiting task that someone has answered shows them.
 * `change` is `useTaskChange`'s: it makes the edit and says whether it worked.
 */
export default function ReplyOutcomes({ task, change }) {
  if (!task.new_reply || task.state === 'done') return null;
  async function waitAgain(days) {
    const day = addDays(today(), days);
    if (await change({ wait_again: true, follow_up_on: day })) toast.success(`Still waiting. Follow up ${formatDate(day)}`);
  }
  const [[firstDays, firstLabel]] = waitChoices;
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What to do with the reply">
      <Button type="button" size="sm" variant="outline" onClick={() => change({ status: 'in_progress' })}><CheckCheck aria-hidden="true" /> Handled</Button>
      <div className="flex items-center">
        <Button type="button" size="sm" variant="outline" className="rounded-r-none" onClick={() => waitAgain(firstDays)}><Hourglass aria-hidden="true" /> Wait {firstLabel}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant="outline" className="-ml-px size-9 rounded-l-none" aria-label="Wait again for another time"><ChevronDown aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroups groups={[waitChoices.map(([days, label]) => <DropdownMenuItem key={days} onSelect={() => waitAgain(days)}><Hourglass /> Wait {label}</DropdownMenuItem>)]} />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
