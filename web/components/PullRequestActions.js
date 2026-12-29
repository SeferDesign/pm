'use client';

import { Bot, ChevronDown, Clipboard, RotateCw } from 'lucide-react';
import { copyFollowUp, launch, rerunChecks } from '../lib/launch.js';
import { followUps } from '../lib/pullrequest.js';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from '@seferdesign/ui';

/** What to do about a pull request that is failing or has comments, as a menu: re-run its checks, or send an agent back to fix them or answer the review. */
export default function PullRequestActions({ task }) {
  // Following checks and review comments is GitHub's: a Bitbucket pull request is only shown.
  const can = task.source === 'github' ? followUps(task.pr_status) : {};
  const disabled = !task.project_repos?.length;
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  if (!can.rerun && !can.fixCi && !can.review) return null;
  const agent = (followup) => launch({ taskId: task.id, followup, repos: task.project_repos });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-7 font-normal text-muted-foreground">Follow up <ChevronDown aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroups groups={[
          [can.rerun ? <DropdownMenuItem key="rerun" onSelect={() => rerunChecks(task.id)}><RotateCw aria-hidden="true" /> Re-run failed checks</DropdownMenuItem> : null],
          [
            can.fixCi ? <DropdownMenuItem key="fix" disabled={disabled} title={title} onSelect={() => agent('fix_ci')}><Bot aria-hidden="true" /> Fix CI with an agent</DropdownMenuItem> : null,
            can.fixCi ? <DropdownMenuItem key="copy-fix" onSelect={() => copyFollowUp(task.id, 'fix_ci')}><Clipboard aria-hidden="true" /> Copy the CI fix prompt</DropdownMenuItem> : null
          ],
          [
            can.review ? <DropdownMenuItem key="review" disabled={disabled} title={title} onSelect={() => agent('address_review')}><Bot aria-hidden="true" /> Address review comments</DropdownMenuItem> : null,
            can.review ? <DropdownMenuItem key="copy-review" onSelect={() => copyFollowUp(task.id, 'address_review')}><Clipboard aria-hidden="true" /> Copy the review prompt</DropdownMenuItem> : null
          ]
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
