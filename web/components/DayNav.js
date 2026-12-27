import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { buttonVariants } from '@seferdesign/ui';

/**
 * The page's address for a day: today is the page itself, so coming back to Today always lands on today. A day that is planned is
 * shown Combined unless the address says `layout=separate`, which the arrows keep.
 */
export const dayHref = (day, today, layout = 'combined') => {
  const params = new URLSearchParams();
  if (day !== today) params.set('day', day);
  if (layout === 'separate') params.set('layout', 'separate');
  const text = params.toString();
  return text ? `/?${text}` : '/';
};

/**
 * Combined | Separate, in the middle of the page's heading: a planned day's tasks and plan side by side, or the tasks alone. Combined needs a
 * plan for the day, so without one the switch is off.
 */
export function LayoutSwitch({ day, today, layout = 'combined', planned = false }) {
  const shown = planned ? layout : 'separate';
  return (
    <div className="inline-flex rounded-md bg-selected p-0.5" role="group" aria-label="Layout" title={planned ? undefined : 'Plan the day to see tasks beside it'}>
      {[['combined', 'Combined'], ['separate', 'Separate']].map(([option, label]) => {
        const classes = cn('rounded-[6px] px-3.5 py-1 text-[13px]', shown === option && 'bg-background');
        return planned
          ? <Link key={option} href={dayHref(day, today, option)} aria-current={shown === option ? 'page' : undefined} className={classes}>{label}</Link>
          : <span key={option} aria-disabled="true" className={cn(classes, 'cursor-not-allowed opacity-50')}>{label}</span>;
      })}
    </div>
  );
}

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
export default function DayNav({ day, today, layout = 'combined', planned = false, past = false, plan = null }) {
  const arrow = buttonVariants({ variant: 'ghost', size: 'icon' });
  return (
    <>
      {past || (planned && layout === 'separate') ? null : <PlanLink day={day} plan={plan} />}
      <Link data-slot="button" href={dayHref(addDays(day, -1), today, layout)} aria-label="Previous day" className={arrow}><ChevronLeft /></Link>
      {day === today ? null : <Link data-slot="button" href={dayHref(today, today, layout)} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Today</Link>}
      <Link data-slot="button" href={dayHref(addDays(day, 1), today, layout)} aria-label="Next day" className={arrow}><ChevronRight /></Link>
    </>
  );
}
