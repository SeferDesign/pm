import Link from 'next/link';
import { ChevronLeft, ChevronRight, Settings } from 'lucide-react';
import { dayLabel, following, previous } from '../lib/plan.js';
import { mondayOf } from '../lib/schedule.js';
import { cn } from '../lib/utils.js';
import { Button, buttonVariants } from '@seferdesign/ui';

const href = (kind, date) => `/plan?kind=${kind}&date=${date}`;

/** Day | Week, previous / today / next, and the link to planning settings. */
export default function PlanNav({ kind, date, today }) {
  const label = kind === 'week' ? `Week of ${dayLabel(mondayOf(date))}` : dayLabel(date);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Plan length">
        {['day', 'week'].map((option) => (
          <Link key={option} href={href(option, date)} aria-current={kind === option ? 'page' : undefined}
            className={cn('rounded px-3 py-1 text-sm capitalize', kind === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>{option}</Link>
        ))}
      </div>
      <Link href={href(kind, previous(date, kind))} aria-label={`Previous ${kind}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronLeft /></Link>
      <span className="min-w-32 text-center text-sm font-medium">{label}</span>
      <Link href={href(kind, following(date, kind))} aria-label={`Next ${kind}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })}><ChevronRight /></Link>
      {(kind === 'week' ? mondayOf(date) === mondayOf(today) : date === today)
        ? <Button type="button" variant="outline" size="sm" disabled>Today</Button>
        : <Link href={href(kind, today)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>Today</Link>}
      <Link href="/plan/settings" className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'ml-auto')}><Settings aria-hidden="true" /> Settings</Link>
    </div>
  );
}
