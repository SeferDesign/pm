// The Tonight queue: agent work that runs overnight (the API's overnight.js). The Apple app's `Overnight` says the same.
import { sourceLabels } from './format.js';

/** Told when a run is queued, cancelled or put away, so what lists them reads again. */
export const overnightEvent = 'pm:overnight';
export const overnightChanged = () => window.dispatchEvent(new Event(overnightEvent));

// The dialog is mounted once, in the layout (TonightDialog).
let ask = null;
export function registerTonight(open) {
  ask = open;
  return () => { if (ask === open) ask = null; };
}
/** Opens "Run tonight" for a task. */
export const runTonight = (taskId) => ask?.(taskId);

export const held = (task) => task.source !== 'pm';

/** What to say about a held task before it is queued. */
export const heldNote = (task) => `Nothing changes in ${sourceLabels[task.source] || task.source} until you say so.`;

/** A run in a few words. */
export function runLine(run) {
  if (run.status === 'queued') return 'Queued for tonight';
  if (run.status === 'running') return 'Running overnight';
  if (run.status === 'failed') return 'Overnight run failed';
  return run.report?.asks ? 'Agent asked' : 'Ready to review';
}

/** What a finished run is missing or did that it should not have, each a sentence. */
export function runWarnings(run) {
  const report = run.report || {};
  return [
    report.pushed ? 'A pull request was opened anyway.' : null,
    report.missing === 'summary' ? 'No review summary.' : null,
    report.missing === 'screenshots' ? 'No screenshots of the screens it changed.' : null
  ].filter(Boolean);
}

/** What can be done with a finished run, beyond the task's own actions. */
export function runChoices(run, task) {
  const report = run.report || {};
  return {
    pullRequest: run.status === 'ready' && run.action === 'coding' && run.held && Boolean(report.thread_id) && !report.pushed,
    comment: run.status === 'ready' && run.action !== 'coding' && run.held && Boolean(report.text) && !report.posted && ['github', 'clickup', 'linear'].includes(task.source)
  };
}
