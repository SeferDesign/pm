import { Bot, ExternalLink } from 'lucide-react';
import { appLink, linkTarget, pullRequestLabel, timeAgo } from '../lib/format.js';
import { threadStatus } from '../lib/agent-runs.js';
import { agentAppLabels } from './agentApps.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import BrandIcon from './BrandIcon.js';

const pullStates = { open: 'open', merged: 'merged', closed: 'closed' };

/**
 * The agents working on a task. pm follows threads in T3 Code only, so that is the app of every row. Each row says which app, what
 * the thread is doing, links to the thread and to its pull request, and when pm last looked.
 */
export default function TaskThreads({ threads }) {
  if (!threads?.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-threads">
      <h2 className="text-lg font-semibold">Agents</h2>
      <ul className="task-list">
        {threads.map((thread) => {
          const status = threadStatus(thread.status);
          const open = thread.link ? appLink(thread.link) : null;
          return (
            <li key={thread.id} className="task-row">
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="task-title">{thread.title || 'Agent thread'}</span>
                <div className="task-meta mt-0">
                  <span className="inline-flex items-center gap-1"><Bot className="size-3.5" aria-hidden="true" />{agentAppLabels.t3}</span>
                  <Badge variant={status.variant} className="px-1.5 py-0 text-[11px]">{status.text}</Badge>
                  {thread.pr_url ? (
                    <a href={thread.pr_url} {...linkTarget(thread.pr_url)} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                      <BrandIcon source="github" className="size-3" />Pull request {pullRequestLabel(thread.pr_url)}{pullStates[thread.pr_state] ? ` · ${pullStates[thread.pr_state]}` : ''}
                    </a>
                  ) : null}
                  <span>checked {timeAgo(thread.checked_at)}</span>
                </div>
              </div>
              {open ? (
                <Button asChild variant="outline" size="sm" className="shrink-0 sm:ml-auto">
                  <a href={open} title="Open the thread in T3 Code"><ExternalLink aria-hidden="true" />Open thread</a>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
