import Link from 'next/link';
import { Check, ChevronLeft, ChevronRight, ListFilter } from 'lucide-react';
import { addMonths, monthOf, showOptions } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { Button, buttonVariants, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';

export const monthLabel = (month) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));

/** The page's address for a view, month and what to show (the default, everything, is left out). */
function href(view, month, show) {
  const params = new URLSearchParams();
  if (view === 'calendar') { params.set('view', 'calendar'); params.set('month', month); }
  if (show !== 'all') params.set('show', show);
  const text = params.toString();
  return text ? `/upcoming?${text}` : '/upcoming';
}

/** List | Calendar, in the middle of the page's heading. */
export function UpcomingSwitch({ view, month, show = 'all' }) {
  return (
    <div className="inline-flex rounded-md bg-selected p-0.5" role="group" aria-label="View">
      {[['list', 'List'], ['calendar', 'Calendar']].map(([option, label]) => (
        <Link key={option} href={href(option, month, show)} aria-current={view === option ? 'page' : undefined}
          className={cn('rounded-[6px] px-3.5 py-1 text-[13px]', view === option && 'bg-background')}>{label}</Link>
      ))}
    </div>
  );
}

/** All | Tasks | Events (kept in the address), behind the filter button. */
export function ShowMenu({ view, month, show = 'all' }) {
  const chosen = showOptions.find(([option]) => option === show)?.[1];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" data-slot="button" variant="ghost" size="sm" aria-label={`Show: ${chosen}`} title="Show"><ListFilter aria-hidden="true" />{show === 'all' ? null : chosen}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {showOptions.map(([option, label]) => (
          <DropdownMenuItem key={option} asChild>
            <Link href={href(view, month, option)} aria-current={show === option ? 'page' : undefined}>{label}{show === option ? <Check className="ml-auto" aria-hidden="true" /> : null}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** With the calendar: the month, and its previous / today / next. */
export default function UpcomingNav({ month, today, show = 'all' }) {
  const thisMonth = monthOf(today);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={href('calendar', addMonths(month, -1), show)} aria-label="Previous month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
      <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
      <Link href={href('calendar', addMonths(month, 1), show)} aria-label="Next month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
      {month === thisMonth
        ? null
        : <Link href={href('calendar', thisMonth, show)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Today</Link>}
    </div>
  );
}
