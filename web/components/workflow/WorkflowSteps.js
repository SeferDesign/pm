'use client';

import { useEffect } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { Button } from '@seferdesign/ui';

/**
 * The shell of a step-by-step Workflow: the steps in a row (the one you are on, and the ones you have done), the step's own content, and
 * Back / Next. `steps` is `[{ key, title }]`, `current` the key you are on, `onGo(key)` how a step is chosen. Steps already visited can be
 * chosen again; the ones ahead cannot (`reached` says how far you have been). The last step has its own action (`finish`), usually a
 * button that writes what you decided: nothing is written before it. `free` steps can be chosen in any order, and ⌘← and ⌘→ step.
 */
export default function WorkflowSteps({ steps, current, onGo, reached = current, children, next, finish, canGoOn = true, free = false }) {
  const index = steps.findIndex((step) => step.key === current);
  const furthest = Math.max(steps.findIndex((step) => step.key === reached), index);
  const last = index === steps.length - 1;
  useEffect(() => {
    if (!free) return undefined;
    const onKey = (event) => {
      const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (!by || !event.metaKey || event.target.closest?.('input, textarea, [contenteditable="true"], [role="dialog"]')) return;
      event.preventDefault();
      if (steps[index + by]) onGo(steps[index + by].key);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  return (
    <div className="grid gap-5">
      <nav aria-label="Steps">
        <ol className="flex flex-wrap gap-x-1 gap-y-2 text-sm">
          {steps.map((step, at) => {
            const done = at < index || (at <= furthest && at !== index);
            return (
              <li key={step.key} className="flex items-center gap-1">
                <button type="button" onClick={() => onGo(step.key)} disabled={!free && at > furthest} aria-current={at === index ? 'step' : undefined}
                  className={cn('inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                    at === index ? 'border-primary/45 bg-primary/10 font-medium text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
                  <span className={cn('inline-flex size-4 items-center justify-center rounded-full text-[10px] tabular-nums', done ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
                    {done ? <Check className="size-3" aria-hidden="true" /> : at + 1}
                  </span>
                  {step.title}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <section aria-label={steps[index]?.title} className="grid gap-4">{children}</section>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => onGo(steps[index - 1].key)} disabled={index <= 0}>Back</Button>
        {last ? finish : next ?? <Button type="button" onClick={() => onGo(steps[index + 1].key)} disabled={!canGoOn}>Next</Button>}
      </div>
    </div>
  );
}
