// How a pull request's standing (a task's `pr_status`) is worded. `problems` are the parts worth a glance in a list; `all` is
// everything known, for the task page.
const checkText = { passing: 'Checks passing', failing: 'Checks failing', pending: 'Checks running' };
const reviewText = { approved: 'Approved', changes_requested: 'Changes requested', review_required: 'Review needed' };

/** [{ key, text, tone }] with tone 'bad', 'good' or 'plain'. */
export function standing(status) {
  if (!status) return { all: [], problems: [] };
  const all = [];
  if (status.checks) all.push({ key: 'checks', text: checkText[status.checks], tone: status.checks === 'failing' ? 'bad' : status.checks === 'passing' ? 'good' : 'plain' });
  if (status.review) all.push({ key: 'review', text: reviewText[status.review], tone: status.review === 'changes_requested' ? 'bad' : status.review === 'approved' ? 'good' : 'plain' });
  if (status.threads) all.push({ key: 'threads', text: `${status.threads} open ${status.threads === 1 ? 'comment' : 'comments'}`, tone: 'bad' });
  if (status.mergeable === 'conflicting') all.push({ key: 'conflict', text: 'Merge conflict', tone: 'bad' });
  return { all, problems: all.filter((item) => item.tone === 'bad') };
}

/** What can be done for a pull request, from its standing. */
export function followUps(status) {
  return {
    rerun: status?.checks === 'failing',
    fixCi: status?.checks === 'failing',
    review: status?.review === 'changes_requested' || Number(status?.threads) > 0
  };
}
