// What the task page shows of an AI review (api/src/ai-review.js).

export const mustFix = (review) => review.findings.filter((finding) => finding.level === 'must_fix').length;

export const findingPlace = (finding) => (finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ''}` : '');

/** The review of the pull request on screen, unless dismissed. */
export const reviewOf = (reviews, url) => (reviews || []).find((review) => review.pr_url === url && !review.dismissed_at) ?? null;

/** running, failed, sent, stale (commits since), changes or passed. `headSha` is the pull request's commit now, when known. */
export function reviewState(review, headSha) {
  if (review.status === 'running' || review.status === 'failed') return review.status;
  if (headSha && headSha !== review.head_sha) return 'stale';
  return review.sent_at ? 'sent' : review.status;
}
