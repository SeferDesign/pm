'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@seferdesign/ui';
import { ScanSearch } from 'lucide-react';
import { reviewOf, reviewState } from '../lib/ai-review.js';
import TaskAiReview from './TaskAiReview.js';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget, pullRequestLabel } from '../lib/format.js';
import { reviewTitle } from '../lib/pullrequest.js';
import ImageThumb from './ImageThumb.js';
import { useArtifacts, reviewPictures } from './TaskArtifacts.js';
import { useTaskPage } from './TaskPageContext.js';

/** A task with an open pull request: where it stands, what to do about it, and the screenshots of the work. */
export default function TaskReviewCard({ task }) {
  const page = useTaskPage();
  const found = useArtifacts();
  const router = useRouter();
  const [merging, setMerging] = useState(false);
  const [asking, setAsking] = useState(false);
  if (!page?.reviewing) return null;
  const { pull, details, thread, askForChange, reload } = page;
  const pictures = reviewPictures(found);
  const review = reviewOf(task.ai_reviews, pull.url);
  const toSend = review && reviewState(review, details?.head_sha) === 'changes';
  // AI review reads GitHub pull requests only, in a folder of the project's.
  const canReview = pull.url.startsWith('https://github.com/') && (task.project_repos || []).length > 0;

  async function askReview() {
    setAsking(true);
    try {
      const result = await apiFetch(`/tasks/${task.id}/reviews`, { method: 'POST', body: { url: pull.url } });
      if (result.agent?.online === false) toast.success('Queued for the Mac helper');
      router.refresh();
    } catch (error) {
      toast.error('Could not start the review', { description: error.message });
    } finally {
      setAsking(false);
    }
  }

  async function merge() {
    if (!window.confirm(`Merge ${pullRequestLabel(pull.url)} into ${details.base_ref}?`)) return;
    setMerging(true);
    try {
      const result = await apiFetch(`/tasks/${task.id}/pull-request/merge`, { method: 'POST', body: { url: pull.url, head_sha: details.head_sha } });
      toast.success(result.message);
      await reload();
      router.refresh();
    } catch (error) {
      toast.error('Could not merge', { description: error.message });
      reload();
    } finally {
      setMerging(false);
    }
  }

  return (
    <section className="grid min-w-0 gap-4 rounded-xl border border-border p-4" aria-label="Pull request review" data-testid="task-review">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-semibold">{reviewTitle(details, pull.status || task.pr_status)}</h2>
        {thread ? <Button type="button" size="sm" variant="secondary" onClick={askForChange}>Ask for a change</Button> : null}
        {canReview && !review ? <Button type="button" size="sm" variant="secondary" onClick={askReview} disabled={asking}><ScanSearch aria-hidden="true" /> Review</Button> : null}
        {details?.preview_url ? <Button asChild size="sm" variant="secondary"><a href={details.preview_url} {...linkTarget(details.preview_url)}>Open preview</a></Button> : null}
        {details?.can_merge ? <Button type="button" size="sm" variant={toSend ? 'secondary' : 'default'} onClick={merge} disabled={merging}>{merging ? 'Merging…' : 'Merge'}</Button> : null}
      </div>
      {pictures.length ? (
        <div className="review-shots flex min-w-0 gap-3 overflow-x-auto" data-image-gallery="" data-testid="review-pictures">
          {pictures.map((picture) => <ImageThumb key={picture.url} src={picture.url} alt={picture.alt} />)}
        </div>
      ) : null}
      {review ? <TaskAiReview key={`${review.id}-${review.status}`} task={task} review={review} headSha={details?.head_sha} onAgain={askReview} asking={asking} /> : null}
    </section>
  );
}
