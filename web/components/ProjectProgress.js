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
      <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent} aria-valuetext={`${text}, ${progress.percent}%`}
        className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-success" style={{ width: `${progress.percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">{text} · {progress.percent}%</p>
    </div>
  );
}
