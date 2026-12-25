import Link from 'next/link';
import { ChevronLeft, ChevronRight, Settings } from 'lucide-react';
import { dayLabel, following, previous } from '../lib/plan.js';
import { mondayOf } from '../lib/schedule.js';
import PlanSwitch from './PlanSwitch.js';
import { buttonVariants } from '@seferdesign/ui';

const href = (kind, date) => `/plan?kind=${kind}&date=${date}`;

/** Day | Week | Overview, previous / next, today when another is shown, and the link to planning settings. */
export default function PlanNav({ kind, date, today, holiday = null }) {
  const label = kind === 'week' ? `Week of ${dayLabel(mondayOf(date))}` : dayLabel(date);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <PlanSwitch current={kind} date={date} />
      {/* One piece, so a narrow screen never wraps an arrow away from its date. */}
      <div className="flex items-center gap-2">
        <Link href={href(kind, previous(date, kind))} aria-label={`Previous ${kind}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
        <span className="min-w-32 text-center text-sm font-medium">{label}{holiday ? <span className="text-muted-foreground">, {holiday}</span> : null}</span>
        <Link href={href(kind, following(date, kind))} aria-label={`Next ${kind}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
      </div>
      {(kind === 'week' ? mondayOf(date) === mondayOf(today) : date === today)
        ? null
        : <Link href={href(kind, today)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link>}
      <div className="ml-auto flex items-center gap-1">
        <Link href="/plan/settings" className={buttonVariants({ variant: 'ghost', size: 'sm' })}><Settings aria-hidden="true" /> Settings</Link>
      </div>
    </div>
  );
}
