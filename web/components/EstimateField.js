'use client';

import { Clock, X } from 'lucide-react';
import { bareField, estimateSizeOf, estimateSizes, estimateText } from '../lib/task-facts.js';
import { durationText } from '../lib/format.js';
import { RichSelect } from '@seferdesign/ui';

/**
 * A task's own page: one small chip, as New Task has it, saying the size ("M") or "None" while there is none (the row's label already says Estimate), with the sizes (XS 15
 * minutes to XL 240) and **No estimate** in its menu. A length that is no size (the planner's, or the source's, which is said) is the chip's
 * text. `onChange` gets the new minutes, or null for none. `bare` (the properties list): text with a chevron, no box.
 */
export function EstimateField({ task, onChange, bare = false }) {
  const minutes = task.estimate_minutes || null;
  const size = estimateSizeOf(minutes);
  const other = size === null ? estimateText(task) : null;
  const placeholder = other ? `${other}${minutes ? '' : ' (source)'}` : 'None';
  const options = [
    ...estimateSizes.map((item) => ({ value: item.size, label: item.size, description: durationText(item.minutes), icon: <Clock /> })),
    ...(minutes ? [{ value: 'none', label: 'No estimate', icon: <X /> }] : [])
  ];
  return (
    <RichSelect aria-label="Estimate" placeholder={placeholder} value={size ?? ''} options={options} className={bare ? bareField : 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5'}
      onValueChange={(value) => onChange(estimateSizes.find((item) => item.size === value)?.minutes ?? null)} />
  );
}
