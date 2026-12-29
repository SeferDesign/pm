import { ExternalLink, GitMerge, GitPullRequest, GitPullRequestClosed } from 'lucide-react';
import { linkTarget, pullRequestLabel, timeAgo } from '../lib/format.js';
import { pullRequestsOf } from '../lib/pullrequest.js';
import { Button } from '@seferdesign/ui';
import PullRequestActions from './PullRequestActions.js';
import PullRequestLink from './PullRequestLink.js';
import PullRequestStanding from './PullRequestStanding.js';

const looks = {
  open: { Icon: GitPullRequest, color: 'text-success', text: 'Open' },
  merged: { Icon: GitMerge, color: 'text-info', text: 'Merged' },
  closed: { Icon: GitPullRequestClosed, color: 'text-danger', text: 'Closed' }
};

/**
 * A task's pull requests, one line each: its state, its number (which opens it beside the page), where its checks and review stand, and a
 * link to it at its source. What to do about a failing or commented one is the Follow up menu. Shows nothing for a task with none.
 */
export default function TaskPullRequests({ task }) {
  const pulls = pullRequestsOf(task);
  if (!pulls.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-pull-requests">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">Pull requests</h2>
        <PullRequestActions task={task} />
      </div>
      <ul className="grid gap-1">
        {pulls.map((pull) => {
          const look = looks[pull.state];
          return (
            <li key={pull.url} className="flex min-h-8 items-center gap-2.5 text-sm" title={pull.checked_at ? `Checked ${timeAgo(pull.checked_at)}` : undefined}>
              <look.Icon className={`size-4 shrink-0 ${look.color}`} aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                <PullRequestLink task={task} url={pull.url} className="font-semibold hover:underline">{pullRequestLabel(pull.url)}</PullRequestLink>
                <span className={look.color}>{look.text}</span>
                {pull.state === 'open' ? <PullRequestStanding status={pull.status} /> : null}
              </span>
              <Button asChild variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground">
                <a href={pull.url} {...linkTarget(pull.url)} title="Open the pull request where it lives" aria-label={`Open ${pullRequestLabel(pull.url)} where it lives`}><ExternalLink aria-hidden="true" /></a>
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
