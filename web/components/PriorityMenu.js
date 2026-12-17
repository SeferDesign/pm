'use client';

import { Check, ChevronDown, CircleAlert, Minus } from 'lucide-react';
import { priorityChoices, priorityLabel, priorityLevel } from '../lib/task-facts.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/** Priority as Linear draws it, and the Apple app: three bars filled up to the level, and a red alert for urgent. Nothing for no priority. */
export function PriorityMark({ priority, decorative = false }) {
  const level = priorityLevel(priority);
  const label = priorityLabel(priority);
  if (!level) return null;
  // In a menu the item's own words name it, so the mark is only a picture there.
  const named = decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  if (level === 4) return <CircleAlert className="size-3.5 shrink-0 text-danger" {...named} />;
  return (
    <svg viewBox="0 0 12 12" className="size-3.5 shrink-0" {...named}>
      {decorative ? null : <title>{label}</title>}
      {[1, 2, 3].map((bar) => (
        <rect key={bar} x={1 + (bar - 1) * 3.75} y={12 - (3 + bar * 2.5) - 0.5} width="2.5" height={3 + bar * 2.5} rx="0.5" fill="currentColor" className={bar <= level ? 'text-foreground/70' : 'text-muted-foreground/40'} />
      ))}
    </svg>
  );
}

/** The priority levels a task's source offers, as menu items with their icons; the task's own is ticked. Shared by the More menu and the Priority field. */
export function PriorityItems({ task, onChange }) {
  const now = priorityLevel(task.priority);
  return priorityChoices(task).map(([value, label]) => {
    const level = value === 'none' ? 0 : priorityLevel(value);
    return (
      <DropdownMenuItem key={value} onSelect={() => level !== now && onChange(value)}>
        {level ? <PriorityMark priority={value} decorative /> : <Minus className="size-3.5" aria-hidden="true" />}
        {label}
        {level === now ? <Check className="ml-auto" aria-label="Current priority" /> : null}
      </DropdownMenuItem>
    );
  });
}

/** Change a task's priority at its source (ClickUp, Linear or Jira). A field of the task's properties: its level, or "No priority", with a chevron. */
export function PriorityMenu({ task, onChange }) {
  const level = priorityLevel(task.priority);
  const name = priorityChoices(task).find(([value]) => priorityLevel(value) === level)?.[1];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" title="Change the priority" aria-label={level ? `Priority ${name}. Change the priority` : 'Set a priority'}
          className={`-ml-2 h-7 px-2 ${level ? '' : 'text-muted-foreground'}`}>
          {level ? <span className="inline-flex items-center gap-1.5 font-normal"><PriorityMark priority={task.priority} decorative />{name || task.priority}</span> : <span className="font-normal">No priority</span>}
          <ChevronDown className="opacity-60" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start"><PriorityItems task={task} onChange={onChange} /></DropdownMenuContent>
    </DropdownMenu>
  );
}
