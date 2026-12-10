'use client';

import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { appLink } from './format.js';

export const launchLabels = { t3: 'T3 thread', rex: 'Rex tab', editor: 'editor' };


const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Queues a launch for `pm agent` on the Mac and follows it for a while, so the toast says whether it worked.
 * The API runs in Docker and cannot start apps on the Mac itself.
 */
/**
 * For T3, pm switches to a thread still open for the task unless `newThread` asks for a fresh one. `prompt` (edited
 * first), `provider` and `model` apply to this thread only.
 */
export async function launch({ taskId, projectId, action, newThread = false, prompt, provider, model, followup }) {
  const id = toast.loading(action === 't3' && !newThread ? 'Opening a T3 thread…' : `Starting ${launchLabels[action]}…`);
  try {
    const { launch: queued, agent } = await apiFetch('/launches', { method: 'POST', body: { task_id: taskId, project_id: projectId, action, new_thread: newThread, prompt, provider, model, followup } });
    if (!agent.online) {
      toast.warning('Queued, but pm agent is not running', {
        id,
        description: 'Run `pm agent` on your Mac (or `pm agent install` to keep it running). Launches wait 10 minutes.'
      });
      return;
    }
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await wait(1000);
      const current = await apiFetch(`/launches/${queued.id}`);
      if (current.status === 'done') {
        toast.success(current.message || `Started ${launchLabels[action]}`, {
          id,
          ...(current.result_url && { action: { label: 'Open', onClick: () => window.location.assign(appLink(current.result_url)) } })
        });
        return;
      }
      if (current.status === 'failed' || current.status === 'expired') {
        toast.error(`Could not start ${launchLabels[action]}`, { id, description: current.message || current.status });
        return;
      }
    }
    toast.info('Still waiting for pm agent', { id, description: 'See Launches for the result.' });
  } catch (error) {
    toast.error(`Could not start ${launchLabels[action]}`, { id, description: error.message });
  }
}

/** Copies the prompt that sends an agent back to a task's pull request: to fix its checks (fix_ci) or answer its review (address_review). */
export async function copyFollowUp(taskId, kind) {
  try {
    const { prompt } = await apiFetch(`/tasks/${taskId}/pull-request/prompt?kind=${kind}`);
    await navigator.clipboard.writeText(prompt);
    toast.success('Copied the follow-up as a prompt');
  } catch (error) {
    toast.error('Could not copy the follow-up', { description: error.message });
  }
}

/** Asks GitHub to run a pull request's failed checks again. */
export async function rerunChecks(taskId) {
  try {
    const result = await apiFetch(`/tasks/${taskId}/pull-request/rerun`, { method: 'POST', body: {} });
    toast.success(result.message);
  } catch (error) {
    toast.error('Could not re-run the checks', { description: error.message });
  }
}

export async function copyPrompt(taskId) {
  try {
    const task = await apiFetch(`/tasks/${taskId}`);
    await navigator.clipboard.writeText(task.prompt);
    toast.success('Copied the task as a prompt', { description: `Branch: ${task.branch}` });
  } catch (error) {
    toast.error('Could not copy the prompt', { description: error.message });
  }
}
