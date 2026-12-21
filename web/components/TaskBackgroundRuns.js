'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight, Loader2, Palette, Search } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { runStartedEvent } from '../lib/launch.js';
import { timeAgo } from '../lib/format.js';
import { backgroundKinds, backgroundRunOpen, backgroundRunStatus, runDuration, runNow } from '../lib/agent-runs.js';
import { Badge } from '@seferdesign/ui';

const kindIcons = { research: Search, design: Palette };

/**
 * The AI's research and design runs on a task, rows of its Agents section (SDC-286). They run in the background on your Mac and say nothing
 * until they comment, so each row says where the run is (waiting for pm agent, running, done, failed) and, while it runs, what it is doing now:
 * the tools it calls, which pm agent sends as it goes. The steps stay with the run once it ends. While one is open the list is read every few
 * seconds; when the last one ends the page is refreshed, since the comment is there and the task has moved to In Review.
 */
export default function TaskBackgroundRuns({ taskId, initial }) {
  const router = useRouter();
  const [runs, setRuns] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  const wasOpen = useRef(initial.some(backgroundRunOpen));
  const open = runs.some(backgroundRunOpen);

  // A refresh of the page brings its own list.
  useEffect(() => { setRuns(initial); }, [initial]);

  useEffect(() => {
    let stopped = false;
    const look = async () => {
      try {
        const next = await apiFetch(`/tasks/${taskId}/background-runs`);
        if (stopped) return;
        setRuns(next);
        const stillOpen = next.some(backgroundRunOpen);
        if (wasOpen.current && !stillOpen) router.refresh();
        wasOpen.current = stillOpen;
      } catch { /* keeps what it shows; the next look tries again */ }
    };
    window.addEventListener(runStartedEvent, look);
    const timer = open ? setInterval(() => { if (document.visibilityState === 'visible') look(); }, 3000) : null;
    const clock = open ? setInterval(() => setNow(Date.now()), 1000) : null;
    return () => {
      stopped = true;
      window.removeEventListener(runStartedEvent, look);
      if (timer) clearInterval(timer);
      if (clock) clearInterval(clock);
    };
  }, [taskId, open, router]);

  if (!runs.length) return null;
  return (
    <>
      {runs.map((run) => {
        const status = backgroundRunStatus(run);
        const Icon = kindIcons[run.action] || Search;
        const kind = backgroundKinds[run.action]?.label || run.action;
        const duration = runDuration(run, now);
        const going = run.status === 'running';
        const steps = [...(run.steps || [])].reverse();
        return (
          <li key={`run-${run.id}`} className="task-row sm:flex-col sm:items-stretch sm:gap-2" data-testid="background-run" data-status={run.status}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="task-title inline-flex items-center gap-1.5"><Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{run.reply ? `${kind}: reply to a comment` : kind}</span>
                <div className="task-meta mt-0">
                  <span className="inline-flex items-center gap-1">AI, in the background</span>
                  <Badge variant={status.variant} className="px-1.5 py-0 text-[11px]">{going ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : null}{status.text}</Badge>
                  {duration ? <span>{backgroundRunOpen(run) ? 'for' : 'took'} {duration}</span> : null}
                  {run.finished_at ? <span>{timeAgo(run.finished_at)}</span> : null}
                  {steps.length ? <span>{steps.length} {steps.length === 1 ? 'step' : 'steps'}</span> : null}
                </div>
              </div>
            </div>
            <p className={`text-sm ${run.status === 'failed' ? 'text-danger' : 'text-muted-foreground'}`} aria-live={going ? 'polite' : undefined}>{runNow(run)}</p>
            {steps.length ? (
              <details className="group" open={going}>
                <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />What it did
                </summary>
                <ol className="mt-1.5 grid max-h-56 gap-1 overflow-auto border-l border-border pl-3 text-xs text-muted-foreground">
                  {steps.map((step, index) => <li key={`${step.at}-${steps.length - index}`} className={index === 0 && going ? 'text-foreground' : undefined}>{step.text}</li>)}
                </ol>
              </details>
            ) : null}
          </li>
        );
      })}
    </>
  );
}
