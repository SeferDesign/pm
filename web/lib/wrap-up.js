// Wrapping up or skipping several merged tasks at once (SDC-278): what a finished run says. The Apple app says the same in its own words.
import { plural } from './format.js';

/**
 * The line a bulk wrap-up ends in. `results` has one entry per task tried: `{ task, error }` when the request failed, `{ task, notDone }` when
 * the task was wrapped up but its source refused to mark it done, `{ task }` when all went well. `skip` is a run of Skip, not Wrap up.
 * Answers `{ level: 'success' | 'warning' | 'error', text, detail }`.
 */
export function bulkWrapSummary(results, skip) {
  const verb = skip ? 'Skipped' : 'Wrapped up';
  const failed = results.filter((result) => result.error);
  const done = results.length - failed.length;
  const notDone = results.filter((result) => !result.error && result.notDone);
  const lines = [...failed.map((result) => `${result.task.title}: ${result.error}`), ...notDone.map((result) => `${result.task.title} is not done: ${result.notDone}`)];
  const detail = lines.length ? `${lines.slice(0, 3).join('\n')}${lines.length > 3 ? `\nand ${lines.length - 3} more` : ''}` : undefined;
  if (failed.length) {
    return { level: done ? 'warning' : 'error', text: done ? `${verb} ${done} of ${plural(results.length, 'task')}` : `Could not ${skip ? 'skip' : 'wrap up'} ${plural(results.length, 'task')}`, detail };
  }
  if (notDone.length) return { level: 'warning', text: `${verb} ${plural(results.length, 'task')}, but ${notDone.length} ${notDone.length === 1 ? 'is' : 'are'} not done`, detail };
  return { level: 'success', text: `${verb} ${plural(results.length, 'task')}`, detail };
}
