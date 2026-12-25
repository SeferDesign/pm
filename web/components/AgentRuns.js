'use client';

import Link from 'next/link';
import { ExternalLink, FileText, MessageSquare } from 'lucide-react';
import { ContextMenu, DropdownMenuItem } from '@seferdesign/ui';
import { agentAppLabels } from './agentApps.js';
import { appLink, linkTarget, timeAgo } from '../lib/format.js';
import { kindLabels, outcomeLabels, outcomeTone, runWho } from '../lib/agent-runs.js';
import { cn } from '../lib/utils.js';

/** A list of agent runs: who ran, what it was, what it came to, and the links to the thread and the pull request. */
export default function AgentRuns({ runs, showTask = false }) {
  return (
    <ul className="task-list">
      {runs.map((run) => {
        const opens = showTask && run.task_id;
        const thread = run.thread_link ? appLink(run.thread_link) : null;
        const pull = run.thread?.pr_url;
        const above = 'relative z-10 hover:text-foreground';
        return (
          <ContextMenu key={run.id} groups={() => [[
            opens ? <DropdownMenuItem key="task" asChild><Link href={`/tasks/${run.task_id}`}><FileText aria-hidden="true" /> Open task</Link></DropdownMenuItem> : null,
            thread ? <DropdownMenuItem key="thread" asChild><a href={thread}><MessageSquare aria-hidden="true" /> Open thread</a></DropdownMenuItem> : null,
            pull ? <DropdownMenuItem key="pull" asChild><a href={pull} {...linkTarget(pull)}><ExternalLink aria-hidden="true" /> Open pull request</a></DropdownMenuItem> : null
          ]]}>
            <li className={cn('task-row relative', opens && 'hover:bg-muted/60')} {...(opens && { 'data-list-row': true, tabIndex: -1 })}>
              <div className="grid min-w-0 gap-0.5">
                <span className="task-title">
                  {opens ? <Link href={`/tasks/${run.task_id}`} data-list-open className="after:absolute after:inset-0">{run.task_title || `Task ${run.task_id}`}</Link> : runWho(run, agentAppLabels)}
                </span>
                {showTask ? <span className="text-xs text-muted-foreground">{runWho(run, agentAppLabels)}</span> : null}
              </div>
              <div className="task-meta shrink-0 sm:ml-auto">
                <span>{kindLabels[run.kind] || run.kind}</span>
                <span className={outcomeTone(run.outcome)} title={run.message || undefined}>{outcomeLabels[run.outcome] || run.outcome}</span>
                {thread ? <a href={thread} className={above}>thread</a> : null}
                {pull ? <a href={pull} {...linkTarget(pull)} className={above}>pull request</a> : null}
                <span>{timeAgo(run.started_at)}</span>
              </div>
            </li>
          </ContextMenu>
        );
      })}
    </ul>
  );
}
