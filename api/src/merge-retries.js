// A pull request is reported merged once. When finishing its task (or moving it to In Review) fails then, because the source is down or
// its token expired, it is kept here and tried again; without that the task stays open and a repeating one never comes back.
import { mergeFailedNotification } from './notifications/detect.js';

const setting = 'pending_merges';
const everyMs = 10 * 60 * 1000;
const forMs = 3 * 24 * 60 * 60 * 1000;

/** `run(kind, task)` finishes (`finish`) or moves (`review`) the task, and throws when the source would not. */
export function createMergeRetries({ store, run, now = () => Date.now(), log = console }) {
  const read = async () => {
    try {
      return JSON.parse(await store.getSetting(setting)) || [];
    } catch {
      return [];
    }
  };
  const write = (list) => store.setSetting(setting, JSON.stringify(list.slice(-100)));

  return {
    /** Keeps one that just failed, and says so once. */
    async failed(kind, task, error) {
      log.error(`${kind} of task ${task.id} after its merge failed: ${error.message}`);
      const list = await read();
      await write([...list.filter((item) => item.task_id !== task.id), { task_id: task.id, kind, since: now(), tried: now() }]);
      await store.recordNotification?.(mergeFailedNotification({ task, kind, message: error.message }));
    },

    async retry() {
      const list = await read();
      const left = [];
      let changed = false;
      for (const item of list) {
        if (now() - item.tried < everyMs) {
          left.push(item);
          continue;
        }
        changed = true;
        const task = await store.getTask(item.task_id);
        if (!task || task.state === 'done' || now() - item.since > forMs) continue;
        try {
          await run(item.kind, task);
        } catch (error) {
          log.error(`${item.kind} of task ${task.id} failed again: ${error.message}`);
          left.push({ ...item, tried: now() });
        }
      }
      if (changed) await write(left);
    }
  };
}
