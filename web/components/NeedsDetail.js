'use client';

import { Bot, Check, ExternalLink, TriangleAlert } from 'lucide-react';
import { Button } from '@seferdesign/ui';
import DecisionRequest from './DecisionRequest.js';
import { launch } from '../lib/launch.js';
import { followUps, standing } from '../lib/pullrequest.js';

const fixes = [['fixCi', 'fix_ci', /check/i], ['review', 'address_review', /review|comment|change/i]];

/** What is wrong with a task's pull request that an agent can be sent to fix: `[{ followup, text }]`. */
export function prFixes(task) {
  // Following checks and review comments is GitHub's: a Bitbucket pull request is only shown.
  if (task.source !== 'github') return [];
  const can = followUps(task.pr_status);
  const { problems } = standing(task.pr_status);
  return fixes.filter(([key]) => can[key]).map(([, followup, words]) => ({ followup, text: problems.find((problem) => words.test(problem.text))?.text })).filter((entry) => entry.text);
}

/**
 * Under a row on Needs Me, so it can be handled there: the agent's question with its choices, what it said it did with the next
 * step, and what is wrong with the pull request with a button that sends an agent to fix it. `item` is `{ question, result }`.
 */
export default function NeedsDetail({ task, item, change }) {
  const { question, result } = item;
  const wrong = prFixes(task);
  if (!question && !result && !wrong.length) return null;
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      {question ? <DecisionRequest taskId={task.id} thread={{ id: question.thread_id, thread_id: question.thread_id, status: 'needs_you', question, title: null }} /> : null}
      {result ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {result.text ? <span className="min-w-0 truncate text-muted-foreground">{result.text}</span> : null}
          {result.action === 'open_pr' && result.url ? <Button asChild size="sm" variant="outline"><a href={result.url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" /> Open pull request</a></Button> : null}
          {result.action === 'mark_done' && task.state !== 'done' ? <Button type="button" size="sm" variant="outline" onClick={() => change({ status: 'done' })}><Check aria-hidden="true" /> Mark done</Button> : null}
        </div>
      ) : null}
      {wrong.map(({ followup, text }) => (
        <div key={followup} className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-medium text-danger"><TriangleAlert className="size-3.5" aria-hidden="true" />{text}</span>
          <Button type="button" size="sm" variant="outline" disabled={!task.project_repos?.length} title={task.project_repos?.length ? undefined : 'Set the project\'s repository folder first'}
            onClick={() => launch({ taskId: task.id, followup, repos: task.project_repos })}><Bot aria-hidden="true" /> Fix with agent</Button>
        </div>
      ))}
    </div>
  );
}
