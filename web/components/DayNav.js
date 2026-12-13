import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../lib/schedule.js';
import { Button, buttonVariants } from './ui/button.js';

const longDay = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

/** The page's address for a day: today is the page itself, so coming back to Today always lands on today. */
export const dayHref = (day, today) => (day === today ? '/' : `/?day=${day}`);

/** Previous day, the day shown, next day, and Today (always there; disabled while on today). The day is only in the address, never remembered. */
export default function DayNav({ day, today }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={dayHref(addDays(day, -1), today)} aria-label="Previous day" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
      <span className="min-w-44 text-center text-sm font-medium" aria-live="polite">{longDay(day)}{day === today ? ' (today)' : ''}</span>
      <Link href={dayHref(addDays(day, 1), today)} aria-label="Next day" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
      {day === today
        ? <Button type="button" variant="outline" size="sm" disabled>Today</Button>
        : <Link href="/" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link>}
    </div>
  );
}
