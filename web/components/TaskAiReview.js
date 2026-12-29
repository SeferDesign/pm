'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, CircleCheck, Loader, RotateCw, Send, TriangleAlert, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { appLink, timeAgo } from '../lib/format.js';
import { runDuration } from '../lib/agent-runs.js';
import { findingPlace, mustFix, reviewState } from '../lib/ai-review.js';

const icons = {
  running: <Loader className="size-4 shrink-0 text-info" aria-hidden="true" />,
  failed: <TriangleAlert className="size-4 shrink-0 text-danger" aria-hidden="true" />,
  stale: <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />,
  changes: <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />,
  passed: <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />,
  sent: <Send className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
};

function title(state, review) {
  if (state === 'running') return 'AI review';
  if (state === 'failed') return 'AI review failed';
  if (state === 'stale') return 'New commits since the AI review';
  if (state === 'sent') return `AI review: ${review.sent.length} sent to the author`;
  if (state === 'passed') return 'AI review passed';
  return `AI review: ${mustFix(review)} to fix`;
}

/** What a finding says: tick it to send it, with where it is and why. */
function Finding({ finding, ticked, onTick }) {
  const place = findingPlace(finding);
  return (
    <li className="flex items-start gap-2.5">
      {onTick ? <input type="checkbox" className="mt-1" checked={ticked} onChange={onTick} aria-label={`Send: ${finding.title}`} /> : null}
      <div className="grid min-w-0 gap-0.5">
        <span className="text-sm font-medium" style={{ overflowWrap: 'anywhere' }}>{finding.title}</span>
        <span className="flex flex-wrap gap-x-3 text-xs">
          <span className={finding.level === 'must_fix' ? 'text-danger' : 'text-muted-foreground'}>{finding.level === 'must_fix' ? 'Must fix' : 'Consider'}</span>
          {place ? <span className="break-all font-mono text-muted-foreground">{place}</span> : null}
        </span>
        {finding.why ? <p className="text-sm text-muted-foreground" style={{ overflowWrap: 'anywhere' }}>{finding.why}</p> : null}
      </div>
    </li>
  );
}

/**
 * The AI review of the card's pull request: a second agent's findings, to send to the one that wrote it or to dismiss. `onAgain` asks for
 * another. Nothing here stops a merge.
 */
export default function TaskAiReview({ task, review, headSha, onAgain, asking }) {
  const router = useRouter();
  const state = reviewState(review, headSha);
  const [ticked, setTicked] = useState(() => new Set(review.findings.flatMap((finding, index) => (finding.level === 'must_fix' ? [index] : []))));
  const [unfolded, setUnfolded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  // While it runs the page is read again, which brings the answer.
  useEffect(() => {
    if (state !== 'running') return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setTick((count) => count + 1);
      router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [state, router]);

  const act = async (path, body, failed) => {
    setBusy(true);
    try {
      const result = await apiFetch(`/tasks/${task.id}/reviews/${review.id}/${path}`, { method: 'POST', body });
      if (path === 'send') toast.success(result.agent?.online === false ? 'Queued for the Mac helper' : 'Sent to the author');
      router.refresh();
    } catch (error) {
      toast.error(failed, { description: error.message });
    } finally {
      setBusy(false);
    }
  };

  const folds = state === 'passed' || state === 'sent' || state === 'stale';
  const shown = review.findings.length > 0 && (state === 'changes' || (folds && unfolded));
  const canSend = state === 'changes' || state === 'passed';
  const link = review.link ? appLink(review.link) : null;
  const consider = review.findings.length - mustFix(review);
  const notes = state === 'running' ? [`Running for ${runDuration(review, Date.now())}`]
    : state === 'failed' ? [review.error]
      : [review.model, state === 'passed' ? consider ? `${consider} to consider` : null : timeAgo(review.finished_at)].filter(Boolean);

  return (
    <div className="grid min-w-0 gap-3 border-t border-divider pt-4" data-testid="ai-review">
      <div className="flex flex-wrap items-center gap-2">
        {icons[state]}
        <h3 className="text-sm font-semibold">{title(state, review)}</h3>
        <span className="mr-auto flex min-w-0 flex-wrap gap-x-3 text-xs text-muted-foreground" suppressHydrationWarning>{notes.map((note) => <span key={note}>{note}</span>)}</span>
        {link ? <Button asChild size="sm" variant="ghost"><a href={link}>Open in T3 Code</a></Button> : null}
        {state === 'stale' || state === 'failed' ? <Button type="button" size="sm" variant="secondary" onClick={onAgain} disabled={asking}><RotateCw aria-hidden="true" /> {state === 'failed' ? 'Try again' : 'Review again'}</Button> : null}
        {folds && review.findings.length ? (
          <Button type="button" size="icon" variant="ghost" className="size-7" aria-expanded={unfolded} aria-label={unfolded ? 'Hide findings' : 'Show findings'} onClick={() => setUnfolded(!unfolded)}>
            <ChevronDown className={unfolded ? 'rotate-180' : ''} aria-hidden="true" />
          </Button>
        ) : null}
        {state === 'passed' || state === 'failed' ? <Button type="button" size="icon" variant="ghost" className="size-7" aria-label="Dismiss the review" title="Dismiss" disabled={busy} onClick={() => act('dismiss', {}, 'Could not dismiss')}><X aria-hidden="true" /></Button> : null}
      </div>
      {shown ? (
        <ul className="grid gap-3">
          {review.findings.map((finding, index) => (
            <Finding key={`${index}-${finding.title}`} finding={finding} ticked={ticked.has(index)}
              onTick={canSend ? () => setTicked((before) => { const next = new Set(before); if (!next.delete(index)) next.add(index); return next; }) : null} />
          ))}
        </ul>
      ) : null}
      {state === 'changes' && review.meets_task ? <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Does what was asked:</span> {review.meets_task}</p> : null}
      {state === 'changes' || (state === 'passed' && unfolded && ticked.size) ? (
        <div className="flex flex-wrap justify-end gap-2">
          {state === 'changes' ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => act('dismiss', {}, 'Could not dismiss')}>Dismiss</Button> : null}
          <Button type="button" size="sm" disabled={busy || !ticked.size} onClick={() => act('send', { findings: [...ticked] }, 'Could not send')}><Send aria-hidden="true" /> Send {ticked.size} to author</Button>
        </div>
      ) : null}
    </div>
  );
}
