'use client';

import { useEffect, useState } from 'react';
import { LoaderCircle } from 'lucide-react';

/**
 * Over a day's calendar while the AI works on the plan: the quick plan under it is dimmed, and a pill says what is happening and
 * for how long (the model on a device can take half a minute). `engine` says who is planning.
 */
export default function PlanningOverlay({ engine, compact = false }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-2" role="status" aria-live="polite">
      <div className="flex items-center gap-2.5 rounded-lg border border-border bg-card/95 px-3.5 py-2 shadow-md backdrop-blur">
        <LoaderCircle className="size-4 animate-spin text-info" aria-hidden="true" />
        <div className="grid leading-tight">
          <span className="text-sm font-medium">Planning… {seconds}s</span>
          {compact ? null : <span className="text-xs text-muted-foreground">{engine}</span>}
        </div>
      </div>
    </div>
  );
}
