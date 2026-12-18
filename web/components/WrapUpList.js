import Link from 'next/link';
import { GitMerge, PackageCheck } from 'lucide-react';
import { timeAgo } from '../lib/format.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';

/**
 * The tasks whose pull request merged and that are not wrapped up yet, newest merge first: `items` are `{ task, merged_at }` (the Needs Me
 * section and the Wrap up page's list). Each opens its task, and has a button that starts the Wrap up workflow for it.
 */
export default function WrapUpList({ items }) {
  return (
    <ul className="task-list">
      {items.map(({ task, merged_at: mergedAt }) => (
        <li key={task.id} className="task-row">
          <GitMerge className="size-4 shrink-0 text-info" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <Link href={`/tasks/${task.id}`} className="task-title hover:underline">{task.title}</Link>
            <div className="task-meta">
              <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal text-info">Merged {mergedAt ? timeAgo(mergedAt) : ''}</Badge>
              {task.state === 'done' ? <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Done</Badge> : null}
              {task.client_name ? <span>{task.client_name}</span> : null}
              {task.project_name ? <span>{task.project_name}</span> : null}
            </div>
          </div>
          <Button asChild variant="outline" size="sm" className="shrink-0">
            <Link href={`/workflows/wrap-up?task=${task.id}`}><PackageCheck aria-hidden="true" /> Wrap up</Link>
          </Button>
        </li>
      ))}
    </ul>
  );
}
