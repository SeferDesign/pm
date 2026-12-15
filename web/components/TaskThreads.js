import { Bot, ExternalLink } from 'lucide-react';
import { appLink, pullRequestLabel, timeAgo } from '../lib/format.js';
import { threadStatus } from '../lib/agent-runs.js';
import { agentAppLabels } from './agentApps.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import BrandIcon from './BrandIcon.js';
import PullRequestActions from './PullRequestActions.js';
import PullRequestLink from './PullRequestLink.js';
import PullRequestStanding from './PullRequestStanding.js';
import StartAgentButtons from './StartAgentButtons.js';

const pullStates = { open: 'open', merged: 'merged', closed: 'closed' };

/**
 * The agents working on a task. pm follows threads in T3 Code only, so that is the app of every row. Each row says which app, what
 * the thread is doing, links to the thread and to its pull request, and when pm last looked. The section is always there: it holds
 * the button that starts an agent (or opens the one already on the task).
 */
export default function TaskThreads({ task }) {
  const threads = task.thread_states || [];
  // The pull requests that close this task and that no agent row already links.
  const shown = new Set(threads.map((thread) => thread.pr_url).filter(Boolean));
  const pulls = (task.pull_requests || []).filter((pull) => !shown.has(pull.url));
  // A closed task with nothing to show has nothing to start either.
  if (task.state === 'done' && !threads.length && !pulls.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-threads">
      <div className="section-heading">
        <h2>{pulls.length ? 'Agents & pull requests' : 'Agents'}</h2>
        <div className="flex flex-wrap items-center gap-2"><StartAgentButtons task={task} /></div>
      </div>
      <PullRequestActions task={task} />
      {threads.length || pulls.length ? null : <p className="text-sm text-muted-foreground">No agents on this task yet.</p>}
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
                    <PullRequestLink task={task} url={thread.pr_url} className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                      <BrandIcon source="github" className="size-3" />Pull request {pullRequestLabel(thread.pr_url)}{pullStates[thread.pr_state] ? ` · ${pullStates[thread.pr_state]}` : ''}
                    </PullRequestLink>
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
        {pulls.map((pull) => (
          <li key={`pull-${pull.id}`} className="task-row">
            <div className="grid min-w-0 flex-1 gap-1">
              <PullRequestLink task={task} url={pull.url} className="task-title hover:underline">{pull.title}</PullRequestLink>
              <div className="task-meta mt-0">
                <span className="inline-flex items-center gap-1"><BrandIcon source="github" className="size-3" />Pull request {pullRequestLabel(pull.url)}</span>
                <span>{pull.status}</span>
                <PullRequestStanding status={pull.pr_status} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
