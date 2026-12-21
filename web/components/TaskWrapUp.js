import Link from 'next/link';
import { PackageCheck } from 'lucide-react';
import { timeAgo } from '../lib/format.js';
import { pullRequestsOf } from '../lib/pullrequest.js';
import { Button } from '@seferdesign/ui';
import Markdown from './Markdown.js';

/**
 * How a task was wrapped up (what shipped and what the client was told), on its page; or, for a task whose pull request merged and that has
 * not been, the way to do it. Shows nothing for any other task (the More menu has Wrap up for those).
 */
export default function TaskWrapUp({ task }) {
  const record = task.wrap_up;
  const merged = task.kind !== 'pr' && pullRequestsOf(task).some((pull) => pull.state === 'merged');
  if (record?.status === 'done') {
    return (
      <section className="grid gap-2" data-testid="task-wrap-up">
        <div className="section-heading">
          <h2>Wrapped up</h2>
          <Button asChild variant="outline" size="sm"><Link href={`/workflows/wrap-up?task=${task.id}`}>Edit</Link></Button>
        </div>
        <div className="grid gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm">
          {record.outcome_note ? <Markdown>{record.outcome_note}</Markdown> : <p className="text-muted-foreground">No note was written.</p>}
          {record.client_update ? <p><span className="font-medium">Told the client:</span> {record.client_update}</p> : null}
          <p className="text-xs text-muted-foreground">{timeAgo(record.created_at)}</p>
        </div>
      </section>
    );
  }
  if (!merged || record) return null;
  return (
    <section className="grid gap-2" data-testid="task-wrap-up">
      <div className="section-heading"><h2>Merged, to wrap up</h2></div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border px-4 py-3 text-sm">
        <span className="text-muted-foreground">Its pull request merged. Record what shipped and tell the client.</span>
        <Button asChild size="sm" className="ml-auto"><Link href={`/workflows/wrap-up?task=${task.id}`}><PackageCheck aria-hidden="true" /> Wrap up</Link></Button>
      </div>
    </section>
  );
}
