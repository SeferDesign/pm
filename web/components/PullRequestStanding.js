import { standing } from '../lib/pullrequest.js';
import { cn } from '../lib/utils.js';

/** A pull request's checks, review and open comments as short chips. `problems` shows only what needs attention (for lists). */
export default function PullRequestStanding({ status, problemsOnly = false }) {
  const { all, problems } = standing(status);
  const shown = problemsOnly ? problems : all;
  if (!shown.length) return null;
  return shown.map((item) => (
    <span key={item.key} className={cn(item.tone === 'bad' && 'font-medium text-danger', item.tone === 'good' && 'text-success')}>{item.text}</span>
  ));
}
