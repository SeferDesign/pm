'use client';

import { Bot, Clipboard, RotateCw } from 'lucide-react';
import { copyFollowUp, launch, rerunChecks } from '../lib/launch.js';
import { followUps } from '../lib/pullrequest.js';
import { Button } from '@seferdesign/ui';

/** What to do about a pull request that is failing or has comments: re-run its checks, or send an agent back to fix them or answer the review. */
export default function PullRequestActions({ task }) {
  // Following checks and review comments is GitHub's: a Bitbucket pull request is only shown.
  const can = task.source === 'github' ? followUps(task.pr_status) : {};
  const disabled = !task.project_repos?.length;
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  if (!can.rerun && !can.fixCi && !can.review) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {can.rerun ? <Button type="button" variant="outline" size="sm" onClick={() => rerunChecks(task.id)} title="Ask GitHub to run the failed checks again"><RotateCw aria-hidden="true" /> Re-run failed checks</Button> : null}
      {can.fixCi ? (
        <>
          <Button type="button" size="sm" disabled={disabled} title={title || 'An agent finds why the checks fail and fixes it on the pull request\'s branch'} onClick={() => launch({ taskId: task.id, followup: 'fix_ci', repos: task.project_repos })}><Bot aria-hidden="true" /> Fix CI with an agent</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => copyFollowUp(task.id, 'fix_ci')} title="Copy the prompt for fixing the checks"><Clipboard aria-hidden="true" /> Copy</Button>
        </>
      ) : null}
      {can.review ? (
        <>
          <Button type="button" size="sm" disabled={disabled} title={title || 'An agent works through the review comments on the pull request\'s branch'} onClick={() => launch({ taskId: task.id, followup: 'address_review', repos: task.project_repos })}><Bot aria-hidden="true" /> Address review comments</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => copyFollowUp(task.id, 'address_review')} title="Copy the prompt for answering the review"><Clipboard aria-hidden="true" /> Copy</Button>
        </>
      ) : null}
    </div>
  );
}
