'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@seferdesign/ui';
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
  if (!page?.reviewing) return null;
  const { pull, details, thread, askForChange, reload } = page;
  const pictures = reviewPictures(found);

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
        {details?.preview_url ? <Button asChild size="sm" variant="secondary"><a href={details.preview_url} {...linkTarget(details.preview_url)}>Open preview</a></Button> : null}
        {details?.can_merge ? <Button type="button" size="sm" onClick={merge} disabled={merging}>{merging ? 'Merging…' : 'Merge'}</Button> : null}
      </div>
      {pictures.length ? (
        <div className="review-shots flex min-w-0 gap-3 overflow-x-auto" data-image-gallery="" data-testid="review-pictures">
          {pictures.map((picture) => <ImageThumb key={picture.url} src={picture.url} alt={picture.alt} />)}
        </div>
      ) : null}
    </section>
  );
}
