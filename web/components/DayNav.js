import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../lib/schedule.js';
import { buttonVariants } from '@seferdesign/ui';

/** The page's address for a day: today is the page itself, so coming back to Today always lands on today. */
export const dayHref = (day, today) => (day === today ? '/' : `/?day=${day}`);

/** The button that opens a day's plan (or plans the day). */
function PlanLink({ day, plan }) {
  return (
    <>
      {plan?.status === 'drafting' ? <span className="text-sm text-muted-foreground">AI is planning…</span> : null}
      <Link data-slot="button" href={`/plan?date=${day}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>{!plan ? 'Plan my day' : plan.status === 'proposed' ? 'Review plan' : 'Open plan'}</Link>
    </>
  );
}

/** The heading's actions for a day: the plan's button, then the previous day, Today (only when another day is shown) and the next. The day is only in the address, never remembered. */
export default function DayNav({ day, today, past = false, plan = null }) {
  const arrow = buttonVariants({ variant: 'ghost', size: 'icon' });
  return (
    <>
      {past ? null : <PlanLink day={day} plan={plan} />}
      <Link data-slot="button" href={dayHref(addDays(day, -1), today)} aria-label="Previous day" className={arrow}><ChevronLeft /></Link>
      {day === today ? null : <Link data-slot="button" href={dayHref(today, today)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Today</Link>}
      <Link data-slot="button" href={dayHref(addDays(day, 1), today)} aria-label="Next day" className={arrow}><ChevronRight /></Link>
    </>
  );
}
