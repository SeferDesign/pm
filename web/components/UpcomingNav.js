import Link from 'next/link';
import { CalendarDays, ChevronLeft, ChevronRight, List } from 'lucide-react';
import { addMonths, monthOf, showOptions } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { Button, buttonVariants } from '@seferdesign/ui';

export const monthLabel = (month) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));

/** The page's address for a view, month and what to show (the default, everything, is left out). */
function href(view, month, show) {
  const params = new URLSearchParams();
  if (view === 'calendar') { params.set('view', 'calendar'); params.set('month', month); }
  if (show !== 'all') params.set('show', show);
  const text = params.toString();
  return text ? `/upcoming?${text}` : '/upcoming';
}

/** List | Calendar, All | Tasks | Events (both kept in the address), and with the calendar the month's previous / today / next. */
export default function UpcomingNav({ view, month, today, show = 'all' }) {
  const thisMonth = monthOf(today);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="View">
        {[['list', 'List', List], ['calendar', 'Calendar', CalendarDays]].map(([option, label, Icon]) => (
          <Link key={option} href={href(option, month, show)} aria-current={view === option ? 'page' : undefined}
            className={cn('inline-flex items-center gap-1.5 rounded px-3 py-1 text-sm', view === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}><Icon className="size-3.5" aria-hidden="true" />{label}</Link>
        ))}
      </div>
      <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Show">
        {showOptions.map(([option, label]) => (
          <Link key={option} href={href(view, month, option)} aria-current={show === option ? 'page' : undefined}
            className={cn('rounded px-3 py-1 text-sm', show === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>{label}</Link>
        ))}
      </div>
      {view === 'calendar' ? (
        <>
          <Link href={href('calendar', addMonths(month, -1), show)} aria-label="Previous month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
          <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
          <Link href={href('calendar', addMonths(month, 1), show)} aria-label="Next month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
          {month === thisMonth
            ? <Button type="button" variant="outline" size="sm" disabled>Today</Button>
            : <Link href={href('calendar', thisMonth, show)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link>}
        </>
      ) : null}
    </div>
  );
}
