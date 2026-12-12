import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, monthOf } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { buttonVariants } from './ui/button.js';

export const monthLabel = (month) => new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T12:00:00Z`));

const href = (view, month) => (view === 'calendar' ? `/upcoming?view=calendar&month=${month}` : '/upcoming');

/** List | Calendar, and with the calendar the month's previous / today / next. */
export default function UpcomingNav({ view, month, today }) {
  const thisMonth = monthOf(today);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="View">
        {[['list', 'List'], ['calendar', 'Calendar']].map(([option, label]) => (
          <Link key={option} href={href(option, month)} aria-current={view === option ? 'page' : undefined}
            className={cn('rounded px-3 py-1 text-sm', view === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>{label}</Link>
        ))}
      </div>
      {view === 'calendar' ? (
        <>
          <Link href={href('calendar', addMonths(month, -1))} aria-label="Previous month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
          <span className="min-w-36 text-center text-sm font-medium">{monthLabel(month)}</span>
          <Link href={href('calendar', addMonths(month, 1))} aria-label="Next month" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
          {month !== thisMonth ? <Link href={href('calendar', thisMonth)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link> : null}
        </>
      ) : null}
    </div>
  );
}
