'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Eye, GitPullRequest, MessageSquare, MoonStar, Play, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { overnightChanged, overnightEvent, runChoices, runLine, runTonight, runWarnings } from '../lib/overnight.js';
import CaptionedPictures from './CaptionedPictures.js';
import LazyMarkdown from './LazyMarkdown.js';

/** A call on a run, then everything that lists runs is read again. */
function useRunCall() {
  const router = useRouter();
  return useCallback(async (path, { method = 'POST', done, failed = 'Could not do that' } = {}) => {
    try {
      await apiFetch(path, { method });
      if (done) toast.success(done);
      overnightChanged();
      router.refresh();
      return true;
    } catch (error) {
      toast.error(failed, { description: error.message });
      return false;
    }
  }, [router]);
}

/** What a finished run left to read: warnings, its review and its screenshots. */
export function OvernightReport({ run }) {
  const report = run.report || {};
  const warnings = runWarnings(run);
  return (
    <div className="grid min-w-0 gap-3 text-sm" data-testid="overnight-report">
      {run.error ? <p className="text-danger">{run.error}</p> : null}
      {warnings.map((warning) => <p key={warning} className="flex items-center gap-1 font-medium text-danger"><TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />{warning}</p>)}
      {report.text ? <div className="min-w-0 [overflow-wrap:anywhere]"><LazyMarkdown taskChips={false}>{report.text}</LazyMarkdown></div> : null}
      {report.images?.length ? <div data-image-gallery=""><CaptionedPictures pictures={report.images} /></div> : null}
    </div>
  );
}

/** The run's own choices, among the card's: sending held work out, and putting the run away. `onDecided` takes the card on. */
export function OvernightActions({ run, task, onDecided }) {
  const call = useRunCall();
  const { pullRequest, comment } = runChoices(run, task);
  const go = async (path, options) => { if (await call(path, options)) onDecided(); };
  return (
    <>
      {pullRequest ? <Button type="button" variant="outline" onClick={() => go(`/overnight/${run.id}/pull-request`, { done: run.report.pr ? 'Asked the agent to push' : 'Asked the agent to open a pull request' })}><GitPullRequest aria-hidden="true" /> {run.report.pr ? 'Push to pull request' : 'Open pull request'}</Button> : null}
      {comment ? <Button type="button" variant="outline" onClick={() => call(`/overnight/${run.id}/comment`, { done: 'Posted the comment', failed: 'Could not post the comment' })}><MessageSquare aria-hidden="true" /> Post comment</Button> : null}
      <Button type="button" variant="outline" data-quiet onClick={() => go(`/overnight/${run.id}`, { method: 'DELETE' })}><X aria-hidden="true" /> Dismiss</Button>
    </>
  );
}

/** The In review choice of an overnight card. */
export function ReviewLater({ onClick }) {
  return <Button type="button" variant="outline" data-quiet onClick={onClick}><Eye aria-hidden="true" /> In review</Button>;
}

/** An open run's buttons: start a waiting one now, or take it out of the queue. */
function Waiting({ run }) {
  const call = useRunCall();
  return (
    <>
      {run.status === 'queued' ? <Button type="button" size="sm" variant="ghost" onClick={() => call(`/overnight/${run.id}/start`)}><Play aria-hidden="true" /> Start now</Button> : null}
      <Button type="button" size="sm" variant="ghost" onClick={() => call(`/overnight/${run.id}`, { method: 'DELETE' })}><X aria-hidden="true" /> Cancel</Button>
    </>
  );
}

/** The runs waiting, running or to be read, read again when one changes. */
export function useOvernightRuns() {
  const [runs, setRuns] = useState([]);
  useEffect(() => {
    let live = true;
    const read = () => apiFetch('/overnight').then((found) => { if (live) setRuns(found.runs || []); }).catch(() => {});
    read();
    window.addEventListener(overnightEvent, read);
    return () => { live = false; window.removeEventListener(overnightEvent, read); };
  }, []);
  return runs;
}

/** On a task's page: what its overnight run is doing. */
export function TonightStatus({ task }) {
  const run = useOvernightRuns().find((item) => item.task_id === task.id);
  if (!run) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
      <MoonStar className="size-4 text-muted-foreground" aria-hidden="true" />
      <span>{runLine(run)}</span>
      {run.status === 'queued' || run.status === 'running' ? <Waiting run={run} /> : null}
      {run.status === 'ready' || run.status === 'failed' ? <Button asChild size="sm" variant="outline"><Link href="/attention">Review</Link></Button> : null}
    </div>
  );
}

/** On Today's End of day: what is queued, and the open tasks that could be. */
export function TonightQueue({ candidates }) {
  const runs = useOvernightRuns();
  const queued = runs.filter((run) => run.status === 'queued' || run.status === 'running');
  const taken = new Set(runs.map((run) => run.task_id));
  const more = candidates.filter((task) => !taken.has(task.id)).slice(0, 5);
  if (!queued.length && !more.length) return null;
  const row = 'flex min-h-9 flex-wrap items-center gap-x-2 text-sm';
  return (
    <section id="tonight" className="grid scroll-mt-4 gap-2">
      <h3 className="text-sm font-medium text-muted-foreground">Tonight</h3>
      <ul className="grid gap-0.5">
        {queued.map((run) => (
          <li key={run.id} className={row}>
            <MoonStar className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Link href={`/tasks/${run.task_id}`} className="min-w-0 flex-1 truncate hover:underline">{run.task.title}</Link>
            {run.status === 'running' ? <span className="text-muted-foreground">Running</span> : null}
            <Waiting run={run} />
          </li>
        ))}
        {more.map((task) => (
          <li key={task.id} className={`${row} text-muted-foreground`}>
            <span className="size-4 shrink-0" aria-hidden="true" />
            <Link href={`/tasks/${task.id}`} className="min-w-0 flex-1 truncate hover:underline">{task.title}</Link>
            <Button type="button" size="sm" variant="ghost" aria-label={`Run ${task.title} tonight`} onClick={() => runTonight(task.id)}><MoonStar aria-hidden="true" /> Tonight</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
