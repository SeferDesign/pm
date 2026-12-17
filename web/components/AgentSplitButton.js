'use client';

import { ChevronDown } from 'lucide-react';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/**
 * One button, as Gmail's Send: the main action (`label`, `icon`, `onClick`, or a form's submit) with an arrow at its end that drops down the
 * other ways (`groups`, as DropdownMenuGroups takes them). Used where a task or an agent can be started in more than one way.
 */
export default function AgentSplitButton({ label, icon, title, onClick, submit = false, disabled = false, menuDisabled = disabled, groups, menuLabel = 'More ways to start', variant = 'default', className }) {
  return (
    <div className={`flex ${className || ''}`}>
      <Button type={submit ? 'submit' : 'button'} size="sm" variant={variant} className="rounded-r-none" disabled={disabled} title={title} onClick={onClick}>
        {icon} {label}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={menuDisabled}>
          <Button type="button" size="sm" variant={variant} className="rounded-l-none border-l border-primary-foreground/30 px-2" aria-label={menuLabel} title={menuLabel}><ChevronDown aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroups groups={groups} />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
