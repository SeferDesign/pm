import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { statusBack } from './task-undo.js';

/** Takes back a wrap-up or a skip of `task` (as it was before), reopening it when `answer` marked it done. `after` reads the page again. */
export async function undoWrapUp(task, answer, after) {
  try {
    // The reopen goes with the DELETE; anything after it (a snooze) is its own change.
    const [reopen = {}, ...then] = answer?.steps?.done?.ok ? statusBack(task) : [];
    const undone = await apiFetch(`/tasks/${task.id}/wrap-up`, { method: 'DELETE', body: reopen });
    if (undone.steps?.reopen && !undone.steps.reopen.ok) toast.warning('Back on the list, still done', { description: undone.steps.reopen.error });
    else for (const body of then) await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body });
    after?.();
  } catch (error) {
    toast.error('Could not undo', { description: error.message });
  }
}
