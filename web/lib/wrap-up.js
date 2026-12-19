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

/** How a bulk wrap-up paces itself (SDC-280): this many tasks, then a pause, and a task a source said to slow down on waits these long before each new try. */
export const wrapUpPacing = { size: 5, pause: 1500, waits: [5000, 15000, 30000] };

const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Wraps up (or skips) `items` in batches, so a long run does not hit a source's rate limit (marking each task done is a write at GitHub,
 * ClickUp, Linear or Jira): one task after another, a pause after each batch, and a task whose try came back `limited` is asked again after a wait.
 * `send(item)` answers `{ error?, notDone?, limited? }` for one task and does not throw; `progress(done, total)` hears of each task that is settled.
 * Answers one `{ task, error?, notDone? }` per item, in order, for `bulkWrapSummary`.
 */
export async function wrapUpInBatches(items, send, { size = wrapUpPacing.size, pause = wrapUpPacing.pause, waits = wrapUpPacing.waits, sleep = sleepFor, progress } = {}) {
  const results = [];
  for (let at = 0; at < items.length; at += size) {
    if (at) await sleep(pause);
    for (const item of items.slice(at, at + size)) {
      let outcome = await send(item);
      for (const wait of waits) {
        if (!outcome.limited) break;
        await sleep(wait);
        outcome = await send(item);
      }
      const { limited, ...said } = outcome;
      results.push({ task: item.task, ...said });
      progress?.(results.length, items.length);
    }
  }
  return results;
}
