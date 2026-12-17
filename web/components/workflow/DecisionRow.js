'use client';

import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { Button } from '../ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu.js';

/**
 * One thing to decide about, in a checklist of them: what it is (`children`, usually the task's title and chips) and the choice made so far,
 * as a menu. `choices` is a list of groups of `{ key, label, icon: Icon, danger? }`; `value` is the chosen key, `onChange(key)` picks. A row
 * that has `detail` shows it under the title (a date, who it waits on). The choice only lives in the page until the last step applies it.
 */
export default function DecisionRow({ children, detail, choices, value, onChange, valueLabel, tone, disabled = false }) {
  const flat = choices.flat();
  const chosen = flat.find((choice) => choice.key === value);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-card px-3 py-2 text-sm">
      <div className="min-w-0 flex-1 basis-60">
        <div className="min-w-0 break-words">{children}</div>
        {detail ? <div className="text-xs text-muted-foreground">{detail}</div> : null}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={disabled}>
          <Button type="button" variant="outline" size="sm" className={cn('min-w-28 justify-between', tone === 'danger' && 'border-danger/50 text-danger')} aria-label={`Decide: ${valueLabel || chosen?.label || 'choose'}`}>
            {chosen?.icon ? <chosen.icon aria-hidden="true" /> : null}
            <span className="flex-1 text-left">{valueLabel || chosen?.label || 'Choose'}</span>
            <ChevronDown aria-hidden="true" className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuGroups groups={choices.map((group) => group.map((choice) => (
            <DropdownMenuItem key={choice.key} onSelect={() => onChange(choice.key)} className={choice.danger ? 'text-danger' : undefined}>
              {choice.icon ? <choice.icon aria-hidden="true" /> : null}
              {choice.label}
            </DropdownMenuItem>
          )))} />
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
