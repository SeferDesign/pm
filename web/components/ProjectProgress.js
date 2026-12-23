import { ProgressBar } from '@seferdesign/ui';
import { progressText } from '../lib/timeline.js';

/**
 * How far along a project is: the tasks done of the tasks done and open (the finished ones are counted from pm's history, since the source's
 * done tasks are dropped a month after they were last seen). Says nothing for a project with no tasks.
 */
export default function ProjectProgress({ progress, className = '' }) {
  const text = progressText(progress);
  if (!text) return null;
  return (
    <div className={`grid gap-1 ${className}`}>
      <ProgressBar value={progress.percent / 100} tone="success" label="Progress" valueText={`${text}, ${progress.percent}%`} />
      <p className="text-xs text-muted-foreground">{text} · {progress.percent}%</p>
    </div>
  );
}
