import Link from 'next/link';
import { agentAppLabels } from './agentApps.js';
import { appLink, linkTarget, timeAgo } from '../lib/format.js';
import { kindLabels, outcomeLabels, outcomeTone, runWho } from '../lib/agent-runs.js';

/** A list of agent runs: who ran, what it was, what it came to, and the links to the thread and the pull request. */
export default function AgentRuns({ runs, showTask = false }) {
  return (
    <ul className="task-list">
      {runs.map((run) => (
        <li key={run.id} className="task-row">
          <div className="grid min-w-0 gap-0.5">
            <span className="task-title">
              {showTask && run.task_id ? <Link href={`/tasks/${run.task_id}`} className="hover:underline">{run.task_title || `Task ${run.task_id}`}</Link> : runWho(run, agentAppLabels)}
            </span>
            {showTask ? <span className="text-xs text-muted-foreground">{runWho(run, agentAppLabels)}</span> : null}
          </div>
          <div className="task-meta shrink-0 sm:ml-auto">
            <span>{kindLabels[run.kind] || run.kind}</span>
            <span className={outcomeTone(run.outcome)} title={run.message || undefined}>{outcomeLabels[run.outcome] || run.outcome}</span>
            {run.thread_link ? <a href={appLink(run.thread_link)} className="hover:text-foreground">thread</a> : null}
            {run.thread?.pr_url ? <a href={run.thread.pr_url} {...linkTarget(run.thread.pr_url)} className="hover:text-foreground">pull request</a> : null}
            <span>{timeAgo(run.started_at)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}
