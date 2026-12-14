import Link from 'next/link';
import { ChevronLeft, ChevronRight, Columns2, PanelRight } from 'lucide-react';
import { addDays } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { durationText } from '../lib/format.js';
import { Button, buttonVariants } from './ui/button.js';

const longDay = (day) => new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));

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
 * Combined | Separate: a planned day's tasks and plan side by side, or the tasks alone. Combined needs a plan for the day, so
 * without one the switch is off.
 */
function LayoutSwitch({ day, today, layout, planned }) {
  const options = [['combined', 'Combined', Columns2], ['separate', 'Separate', PanelRight]];
  return (
    <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Layout" title={planned ? undefined : 'Plan the day to see the tasks and the plan side by side'}>
      {options.map(([option, label, Icon]) => {
        const classes = cn('inline-flex items-center gap-1.5 rounded px-3 py-1 text-sm', layout === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground');
        return planned
          ? <Link key={option} href={dayHref(day, today, option)} aria-current={layout === option ? 'page' : undefined} className={classes}><Icon className="size-3.5" aria-hidden="true" />{label}</Link>
          : <span key={option} aria-disabled="true" className={cn(classes, 'cursor-not-allowed opacity-50 hover:text-muted-foreground')}><Icon className="size-3.5" aria-hidden="true" />{label}</span>;
      })}
    </div>
  );
}

const planStatus = { drafting: 'AI is planning', proposed: 'Proposed', locked: 'Booked' };

/** Where a day's plan stands ("Booked: 3h across 3 blocks"), with the button that opens it (or plans the day, with none). */
function PlanBar({ day, plan }) {
  const blocks = plan?.blocks || [];
  const text = !plan ? 'Not planned yet' : plan.status === 'drafting' ? 'AI is planning…'
    : `${planStatus[plan.status] || 'Planned'}: ${durationText(blocks.reduce((sum, block) => sum + block.minutes, 0))} across ${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}`;
  return (
    <>
      <span className="text-sm text-muted-foreground">{text}</span>
      <Link href={`/plan?date=${day}`} className={buttonVariants({ variant: plan ? 'outline' : 'default', size: 'sm' })}>{!plan ? 'Plan my day' : plan.status === 'proposed' ? 'Review plan' : 'Open plan'}</Link>
    </>
  );
}

/** Previous day, the day shown, next day, and Today (always there; disabled while on today), then (combined) the plan's status and button, and the layout. The day is only in the address, never remembered. */
export default function DayNav({ day, today, layout = 'combined', planned = false, past = false, plan = null }) {
  const shown = planned ? layout : 'separate';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Link href={dayHref(addDays(day, -1), today, layout)} aria-label="Previous day" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
      <span className="min-w-44 text-center text-sm font-medium" aria-live="polite">{longDay(day)}{day === today ? ' (today)' : ''}</span>
      <Link href={dayHref(addDays(day, 1), today, layout)} aria-label="Next day" className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
      {day === today
        ? <Button type="button" variant="outline" size="sm" disabled>Today</Button>
        : <Link href={dayHref(today, today, layout)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link>}
      {past ? null : (
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {planned && layout === 'combined' ? <PlanBar day={day} plan={plan} /> : null}
          <LayoutSwitch day={day} today={today} layout={shown} planned={planned} />
        </div>
      )}
    </div>
  );
}
