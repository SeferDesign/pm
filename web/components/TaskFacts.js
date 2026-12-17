'use client';

import { CircleAlert, Clock, ListChecks, MessageSquare, MessageSquareReply, Users } from 'lucide-react';
import { assigneesText, commentChip, estimateText, priorityLabel, priorityLevel, progressChip } from '../lib/task-facts.js';

/** Priority as Linear draws it, and the Apple app: three bars filled up to the level, and a red alert for urgent. Nothing for no priority. */
export function PriorityMark({ priority }) {
  const level = priorityLevel(priority);
  const label = priorityLabel(priority);
  if (!level) return null;
  if (level === 4) return <CircleAlert className="size-3.5 shrink-0 text-danger" role="img" aria-label={label} />;
  return (
    <svg viewBox="0 0 12 12" className="size-3.5 shrink-0" role="img" aria-label={label}>
      <title>{label}</title>
      {[1, 2, 3].map((bar) => (
        <rect key={bar} x={1 + (bar - 1) * 3.75} y={12 - (3 + bar * 2.5) - 0.5} width="2.5" height={3 + bar * 2.5} rx="0.5" fill="currentColor" className={bar <= level ? 'text-foreground/70' : 'text-muted-foreground/40'} />
      ))}
    </svg>
  );
}

/**
 * What a row says about the work around a task, each only when it is true: its estimate, who it is assigned to and its latest comment (a waiting
 * task that was answered says "Reply from X" in the info tone, with its own icon, so it does not rest on colour).
 */
export function TaskFacts({ task, detail = false }) {
  const estimate = estimateText(task);
  const assignees = assigneesText(task, { always: detail });
  const comment = commentChip(task);
  const progress = progressChip(task);
  return (
    <>
      {progress ? <span title={progress.title} className={`inline-flex items-center gap-1 ${progress.complete ? 'text-success' : ''}`}><ListChecks className="size-3" aria-hidden="true" />{progress.text}<span className="sr-only"> {progress.title}</span></span> : null}
      {estimate ? <span title="Estimate" className="inline-flex items-center gap-1"><Clock className="size-3" aria-hidden="true" /><span className="sr-only">Estimate </span>{estimate}</span> : null}
      {assignees ? <span title={`Assigned to ${(task.assignees || []).join(', ')}`} className="inline-flex items-center gap-1"><Users className="size-3" aria-hidden="true" /><span className="sr-only">Assigned to </span>{assignees}</span> : null}
      {comment ? (
        <span title={comment.title} className={`inline-flex items-center gap-1 ${comment.reply ? 'font-medium text-info' : ''}`}>
          {comment.reply ? <MessageSquareReply className="size-3" aria-hidden="true" /> : <MessageSquare className="size-3" aria-hidden="true" />}
          {comment.text ? <span>{comment.text}</span> : null}
          <span className="sr-only">{comment.title}</span>
        </span>
      ) : null}
    </>
  );
}
