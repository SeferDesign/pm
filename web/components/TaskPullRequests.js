import { ExternalLink, GitMerge, GitPullRequest, GitPullRequestClosed } from 'lucide-react';
import { linkTarget, pullRequestLabel, timeAgo } from '../lib/format.js';
import { pullRequestsOf } from '../lib/pullrequest.js';
import { Button } from './ui/button.js';
import { PictureStrip, PicturesProblem } from './TaskPictures.js';
import PullRequestActions from './PullRequestActions.js';
import PullRequestLink from './PullRequestLink.js';
import PullRequestStanding from './PullRequestStanding.js';

const looks = {
  open: { Icon: GitPullRequest, color: 'text-success', text: 'Open' },
  merged: { Icon: GitMerge, color: 'text-info', text: 'Merged' },
  closed: { Icon: GitPullRequestClosed, color: 'text-danger', text: 'Closed' }
};

/**
 * A task's pull requests, the first section of its page: one row each. The first line is its state, its number (which opens it beside the
 * page), where its checks and review stand, when pm last looked, and a link to it at its source; the second, small thumbnails of the
 * screenshots in its description. Shows nothing for a task with none.
 */
export default function TaskPullRequests({ task }) {
  const pulls = pullRequestsOf(task);
  if (!pulls.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-pull-requests">
      <div className="section-heading"><h2>Pull requests</h2></div>
      <PullRequestActions task={task} />
      <ul className="task-list">
        {pulls.map((pull) => {
          const look = looks[pull.state];
          return (
            <li key={pull.url} className="task-row sm:flex-col sm:items-stretch sm:gap-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="task-meta mt-0 min-w-0 flex-1 gap-x-3 text-sm">
                  <look.Icon className={`size-4 shrink-0 ${look.color}`} aria-hidden="true" />
                  <PullRequestLink task={task} url={pull.url} className="task-title hover:underline">{pullRequestLabel(pull.url)}</PullRequestLink>
                  <span className={`font-medium ${look.color}`}>{look.text}</span>
                  {pull.state === 'open' ? <PullRequestStanding status={pull.status} /> : null}
                  {pull.checked_at ? <span>checked {timeAgo(pull.checked_at)}</span> : null}
                </div>
                <Button asChild variant="outline" size="sm" className="shrink-0">
                  <a href={pull.url} {...linkTarget(pull.url)} title="Open the pull request where it lives"><ExternalLink aria-hidden="true" />Open</a>
                </Button>
              </div>
              <PictureStrip from="pull_request" link={pull.url} />
            </li>
          );
        })}
      </ul>
      <PicturesProblem />
    </section>
  );
}
