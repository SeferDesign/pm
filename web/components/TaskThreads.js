import { appLink, linkTarget, timeAgo } from '../lib/format.js';
import { threadStatus } from '../lib/agent-runs.js';
import { Badge } from './ui/badge.js';
import BrandIcon from './BrandIcon.js';

/** The agent threads connected to a task: each links to its thread in T3 Code and says whether it is running, waiting on you, idle or done. */
export default function TaskThreads({ threads }) {
  if (!threads?.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-threads">
      <h2 className="text-lg font-semibold">Agents in T3 Code</h2>
      <ul className="task-list">
        {threads.map((thread) => {
          const status = threadStatus(thread.status);
          return (
            <li key={thread.id} className="task-row">
              <Badge variant={status.variant} className="px-1.5 py-0 text-[11px]">{status.text}</Badge>
              <a href={appLink(thread.link)} title="Open the thread in T3 Code" className="task-title hover:underline">{thread.title || 'Agent thread'}</a>
              <div className="task-meta shrink-0 sm:ml-auto">
                {thread.pr_url ? <a href={thread.pr_url} {...linkTarget(thread.pr_url)} className="inline-flex items-center gap-1 hover:text-foreground"><BrandIcon source="github" className="size-3" />Pull request</a> : null}
                <span>checked {timeAgo(thread.checked_at)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
