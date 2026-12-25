import { ProgressBar } from '@seferdesign/ui';
import { progressText } from '../lib/timeline.js';

/**
 * How far along a project is: the tasks done of the tasks done and open (the finished ones are counted from pm's history, since the source's
 * done tasks are dropped a month after they were last seen), as a bar whose tooltip has the figures. Nothing until something is done.
 */
export default function ProjectProgress({ progress, className = '' }) {
  const text = progressText(progress);
  if (!text || !progress.done) return null;
  return (
    <div className={className} title={`${text}, ${progress.percent}%`}>
      <ProgressBar value={progress.percent / 100} tone="success" label="Progress" valueText={`${text}, ${progress.percent}%`} />
    </div>
  );
}
