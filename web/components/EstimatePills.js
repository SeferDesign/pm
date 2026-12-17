'use client';

import { estimateSizeOf, estimateSizes, estimateText } from '../lib/task-facts.js';
import { durationText } from '../lib/format.js';
import { cn } from '../lib/utils.js';

/**
 * A small row of size pills (XS, S, M, L, XL), none chosen to start with: the task's estimate, as the planner books it. Choosing the pill
 * that is chosen already takes the estimate back. `value` is the minutes (a length that is no size leaves every pill off); `onChange` gets the
 * new minutes, or null for none.
 */
export default function EstimatePills({ value = null, onChange, disabled = false, className }) {
  return (
    <div role="radiogroup" aria-label="Estimate" className={cn('inline-flex flex-wrap items-center gap-1', className)}>
      {estimateSizes.map(({ size, minutes }) => {
        const chosen = value === minutes;
        return (
          <button key={size} type="button" role="radio" aria-checked={chosen} disabled={disabled} onClick={() => onChange(chosen ? null : minutes)}
            title={chosen ? `${size}, ${durationText(minutes)}. Click to clear` : `${size}: ${durationText(minutes)}`}
            className={cn('inline-flex h-6 min-w-6 items-center justify-center rounded-full border px-1 text-[11px] font-medium leading-none transition-colors disabled:pointer-events-none disabled:opacity-50',
              chosen ? 'border-primary bg-primary text-primary-foreground' : 'border-input text-muted-foreground hover:bg-accent hover:text-foreground')}>
            {size}
          </button>
        );
      })}
    </div>
  );
}

/** A task's own page: the pills, and after them the length when it is no size (the planner's, or the source's, which is said). */
export function EstimateField({ task, onChange }) {
  const text = estimateText(task);
  return (
    <>
      <EstimatePills value={task.estimate_minutes} onChange={onChange} />
      {text && estimateSizeOf(task.estimate_minutes) === null ? <span title={task.estimate_minutes ? undefined : 'Estimated at its source'}>{text}{task.estimate_minutes ? '' : ' · source'}</span> : null}
    </>
  );
}
