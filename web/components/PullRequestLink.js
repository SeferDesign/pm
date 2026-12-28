'use client';

import { useEffect, useState } from 'react';
import { CircleCheck, CircleDashed, CircleX, ExternalLink, GitBranch, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Hourglass, MessageSquare, MessageSquareWarning, Rocket } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { formatDate, linkTarget, plural, pullRequestLabel, timeAgo } from '../lib/format.js';
import { checkSummary, checksByNeed, pullState, readsLive, reviewerState } from '../lib/pullrequest.js';
import { cn } from '../lib/utils.js';
import { Badge, Button, Skeleton, Sheet, SheetContent, SheetDescription, SheetTitle } from '@seferdesign/ui';
import BrandIcon from './BrandIcon.js';
import Markdown from './LazyMarkdown.js';
import PullRequestStanding from './PullRequestStanding.js';

const stateLook = {
  Open: { Icon: GitPullRequest, variant: 'success' },
  Draft: { Icon: GitPullRequestDraft, variant: 'outline' },
  Merged: { Icon: GitMerge, variant: 'info' },
  Closed: { Icon: GitPullRequestClosed, variant: 'danger' }
};
const checkLook = {
  passing: { Icon: CircleCheck, className: 'text-success', word: 'Passing' },
  failing: { Icon: CircleX, className: 'text-danger', word: 'Failing' },
  pending: { Icon: CircleDashed, className: 'text-muted-foreground', word: 'Running' }
};
const reviewerLook = { approved: CircleCheck, changes_requested: MessageSquareWarning, commented: MessageSquare, requested: Hourglass };

function Section({ title, children }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** What GitHub says about one pull request, read when the pane opens: who and where, how it is going (checks, review, open comments), what it says. */
function PullRequestDetails({ task, url }) {
  const [found, setFound] = useState(null);
  useEffect(() => {
    let current = true;
    apiFetch(`/tasks/${task.id}/pull-request?url=${encodeURIComponent(url)}`)
      .then((details) => current && setFound({ details }))
      .catch((error) => current && setFound({ error: error.message }));
    return () => { current = false; };
  }, [task.id, url]);

  const openOnGithub = (
    <Button asChild variant="outline" size="sm" className="justify-self-start">
      <a href={url} {...linkTarget(url)}><BrandIcon source="github" className="size-3.5" />Open on GitHub<ExternalLink aria-hidden="true" /></a>
    </Button>
  );
  if (!found) {
    return (
      <div className="grid gap-4" role="status" aria-label="Loading the pull request">
        <SheetTitle className="sr-only">Pull request {pullRequestLabel(url)}</SheetTitle>
        <div className="grid gap-2"><Skeleton className="h-6 w-3/4" /><Skeleton className="h-4 w-1/2" /></div>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (found.error) {
    return (
      <div className="grid gap-3">
        <SheetTitle>Pull request {pullRequestLabel(url)}</SheetTitle>
        <SheetDescription role="alert">Could not read it from GitHub: {found.error}</SheetDescription>
        {openOnGithub}
      </div>
    );
  }
  const { details } = found;
  const state = pullState(details);
  const { Icon, variant } = stateLook[state];
  const when = details.state === 'merged' ? ['merged', details.merged_at] : details.state === 'closed' ? ['closed', details.closed_at] : ['opened', details.created_at];
  const checks = checksByNeed(details.checks);
  const reviewers = details.reviewers || [];
  const standing = { checks: details.pr_checks, review: details.pr_review, threads: details.pr_threads, mergeable: details.pr_mergeable };
  return (
    <div className="grid gap-5" data-pull-request={details.number}>
      <div className="grid gap-2">
        <SheetTitle>{details.title} <span className="font-normal text-muted-foreground">{pullRequestLabel(details.url)}</span></SheetTitle>
        <SheetDescription asChild>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Badge variant={variant} className="gap-1"><Icon aria-hidden="true" />{state}</Badge>
            <span>{details.author ? `${details.author} ` : ''}{when[0]} <span title={formatDate(when[1])}>{timeAgo(when[1])}</span></span>
          </div>
        </SheetDescription>
        <p className="flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="[overflow-wrap:anywhere]">{details.head_ref}</span><span aria-label="into">→</span><span>{details.base_ref}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          <span className="text-success">+{details.additions.toLocaleString('en')}</span> <span className="text-danger">−{details.deletions.toLocaleString('en')}</span>
          {', '}{plural(details.changed_files, 'file')}{', '}{plural(details.commit_count, 'commit')}
        </p>
        {details.labels.length ? <div className="flex flex-wrap gap-1">{details.labels.map((label) => <Badge key={label} variant="outline" className="px-1.5 py-0 text-[11px]">{label}</Badge>)}</div> : null}
        {state === 'Open' || state === 'Draft' ? <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm"><PullRequestStanding status={standing} /></p> : null}
      </div>

      {checks.length ? (
        <Section title={`Checks: ${checkSummary(details.checks)}`}>
          <ul className="grid gap-1 text-sm">
            {checks.map((check) => {
              const look = checkLook[check.state] || checkLook.pending;
              return (
                <li key={`${check.name}-${check.suite_id}`} className="flex items-start gap-2">
                  <look.Icon className={cn('mt-0.5 size-4 shrink-0', look.className)} aria-label={look.word} />
                  {check.url ? <a href={check.url} {...linkTarget(check.url)} className="min-w-0 [overflow-wrap:anywhere] hover:underline">{check.name}</a> : <span className="min-w-0 [overflow-wrap:anywhere]">{check.name}</span>}
                </li>
              );
            })}
          </ul>
          {details.dispatch_url ? (
            <Button asChild variant="outline" size="sm" className="justify-self-start">
              <a href={details.dispatch_url} {...linkTarget(details.dispatch_url)}><Rocket aria-hidden="true" />{details.pr_checks === 'pending' ? 'Watch' : 'Open'} in Dispatch</a>
            </Button>
          ) : null}
        </Section>
      ) : null}

      {reviewers.length ? (
        <Section title="Reviewers">
          <ul className="grid gap-1 text-sm">
            {reviewers.map((reviewer) => {
              const ReviewIcon = reviewerLook[reviewer.state] || Hourglass;
              return (
                <li key={reviewer.name} className="flex items-start gap-2">
                  <ReviewIcon className={cn('mt-0.5 size-4 shrink-0', reviewer.state === 'approved' ? 'text-success' : reviewer.state === 'changes_requested' ? 'text-danger' : 'text-muted-foreground')} aria-hidden="true" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{reviewer.name} <span className="text-muted-foreground">{reviewerState(reviewer)}</span></span>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}

      {details.threads.length ? (
        <Section title="Open comments">
          <ul className="grid gap-2 text-sm">
            {details.threads.slice(0, 5).map((thread, index) => (
              <li key={`${thread.path}-${thread.line}-${index}`} className="grid gap-0.5 rounded-md border border-border px-2.5 py-1.5">
                <span className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">{thread.path ? `${thread.path}${thread.line ? `:${thread.line}` : ''}` : 'General'}{thread.outdated ? ' (outdated)' : ''}</span>
                {thread.comments[0] ? <span className="line-clamp-3 [overflow-wrap:anywhere]"><span className="font-medium">{thread.comments[0].author}</span> {thread.comments[0].body}</span> : null}
              </li>
            ))}
          </ul>
          {details.threads.length > 5 ? <p className="text-xs text-muted-foreground">And {details.threads.length - 5} more on GitHub.</p> : null}
        </Section>
      ) : null}

      {details.body?.trim() ? (
        <Section title="Description">
          <Markdown>{details.body}</Markdown>
        </Section>
      ) : null}

      {openOnGithub}
    </div>
  );
}

/**
 * A pull request's address, opening what GitHub says about it in a pane down the right-hand side (a sheet from the bottom on a narrow
 * screen) instead of leaving pm. A pull request pm cannot read (not GitHub's) stays a link out. `task` is the task it was found on:
 * pm reads it with that task's account, and only the task's own pull requests can be read.
 */
export default function PullRequestLink({ task, url, className, children, ...props }) {
  const [open, setOpen] = useState(false);
  if (!readsLive(url)) return <a href={url || undefined} {...linkTarget(url)} className={className} {...props}>{children}</a>;
  return (
    <>
      <button type="button" className={cn('cursor-pointer text-left', className)} onClick={() => setOpen(true)} aria-haspopup="dialog" {...props}>{children}</button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined} className="md:w-[32rem]" data-pull-request-pane="">
          {open ? <PullRequestDetails task={task} url={url} /> : null}
        </SheetContent>
      </Sheet>
    </>
  );
}
