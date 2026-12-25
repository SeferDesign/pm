import Link from 'next/link';
import { cn } from '../lib/utils.js';

/** Day | Week | Overview: what of planning is on screen. */
export default function PlanSwitch({ current, date }) {
  const options = [['day', 'Day', `/plan?kind=day&date=${date}`], ['week', 'Week', `/plan?kind=week&date=${date}`], ['overview', 'Overview', `/week?week=${date}`]];
  return (
    <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Plan view">
      {options.map(([option, label, href]) => (
        <Link key={option} href={href} aria-current={current === option ? 'page' : undefined}
          className={cn('rounded px-3 py-1 text-sm', current === option ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>{label}</Link>
      ))}
    </div>
  );
}
