'use client';

import { toast } from 'sonner';
import { apiFetch } from './client-api.js';
import { progressToast } from './progress.js';
import { appLink } from './format.js';

export const launchLabels = { agent: 'an agent', terminal: 'terminal', editor: 'editor' };


// The dialog that asks which folder to use is mounted once, in the layout (RepoChooser); this is how launches reach it.
let askRepo = null;
export function registerRepoChooser(ask) {
  askRepo = ask;
  return () => { if (askRepo === ask) askRepo = null; };
}

/** A folder's name (its last part), for lists. */
export const repoName = (path) => String(path).replace(/\/+$/, '').split('/').pop() || path;

/** Asks which of a project's folders to work in. Null if there is only one, or if you cancel (`chosen` says which). */
export async function chooseRepo(repos, action) {
  if (!repos || repos.length < 2) return { chosen: true, repo: undefined };
  const repo = askRepo ? await askRepo({ repos, action }) : null;
  return { chosen: Boolean(repo), repo: repo || undefined };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Queues the launch. One that was sent without a folder because a thread might be open is asked again with one when it was not. */
async function queue(body, repos) {
  try {
    return await apiFetch('/launches', { method: 'POST', body });
  } catch (error) {
    if (error.status !== 409 || !repos?.length || !/choose which one/.test(error.message)) throw error;
    const asked = await chooseRepo(repos, body.action);
    if (!asked.chosen) throw new Error('No folder chosen');
    return apiFetch('/launches', { method: 'POST', body: { ...body, repo: asked.repo } });
  }
}

/**
 * Queues a launch for `pm agent` on the Mac and follows it for a while, so the toast says whether it worked.
 * The API runs in Docker and cannot start apps on the Mac itself.
 */
/**
 * `action: 'agent'` starts an agent in `app`, else the project's app, else the one chosen in Settings (T3, Claude Code or
 * Codex). For T3, pm switches to a thread still open for the task unless `newThread` asks for a fresh one. `prompt` (edited
 * first), `provider` and `model` apply to this agent only (T3 uses them). A project with several folders asks which to use
 * (`repos`), unless `repo` was already chosen, or this may only switch to a thread that is open (`hasThread`: found in whichever
 * folder it is; if the app turns out not to be T3, the answer is to choose a folder, and this asks then). `onStarted` is called
 * when the launch also moved the task to in progress.
 */
export async function launch({ taskId, projectId, action = 'agent', app, newThread = false, prompt, provider, model, followup, repos, repo: chosenRepo, hasThread = false, onStarted }) {
  let repo = chosenRepo;
  const reopens = action === 'agent' && !newThread && !followup && hasThread;
  if (!repo && !reopens) {
    const asked = await chooseRepo(repos, action);
    if (!asked.chosen) return;
    repo = asked.repo;
  }
  const id = toast.loading(reopens ? 'Opening an agent…' : `Starting ${launchLabels[action]}…`);
  try {
    const { launch: queued, agent, message: started } = await queue({ task_id: taskId, project_id: projectId, action, app, new_thread: newThread, prompt, provider, model, followup, repo }, reopens && !repo ? repos : null);
    // An agent started for a task that was not started also started the task, at its source: `onStarted` shows it.
    if (started) onStarted?.();
    if (!agent.online) {
      toast.warning('Queued, but pm agent is not running', {
        id,
        description: 'Run `pm agent` on your Mac (or `pm agent install` to keep it running). Launches wait 10 minutes.'
      });
      return;
    }
    await follow(queued.id, id, { failure: `Could not start ${launchLabels[action]}`, success: `Started ${launchLabels[action]}` });
  } catch (error) {
    toast.error(`Could not start ${launchLabels[action]}`, { id, description: error.message });
  }
}

/** Follows a queued launch in the toast `id` until pm agent has run it (or given up), up to 40 seconds. */
async function follow(launchId, id, { success, failure }) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    await wait(1000);
    const current = await apiFetch(`/launches/${launchId}`);
    if (current.status === 'done') {
      toast.success(current.message || success, {
        id,
        ...(current.result_url && { action: { label: 'Open', onClick: () => window.location.assign(appLink(current.result_url)) } })
      });
      return;
    }
    if (current.status === 'failed' || current.status === 'expired') {
      toast.error(failure, { id, description: current.message || current.status });
      return;
    }
  }
  progressToast('Still waiting for pm agent', { id, description: 'See Launches for the result.' });
}

/**
 * Sends a message to an agent thread that is already open on a task. pm agent hands it to T3 Code as typed, so `/skill` lines work as
 * they do in the agent's own prompt; a thread that is busy takes it as its next turn, and one waiting on a question as the answer.
 */
export async function sendThreadMessage({ taskId, threadId, text }) {
  const id = toast.loading('Sending the message…');
  try {
    const { agent, launch: queued } = await apiFetch('/launches', { method: 'POST', body: { action: 'message', task_id: taskId, thread_id: threadId, text } });
    if (!agent.online) {
      toast.warning('Queued, but pm agent is not running', {
        id,
        description: 'Run `pm agent` on your Mac (or `pm agent install` to keep it running). Messages wait 10 minutes.'
      });
      return;
    }
    await follow(queued.id, id, { failure: 'Could not send the message', success: 'Sent the message' });
  } catch (error) {
    toast.error('Could not send the message', { id, description: error.message });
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

/** The task's branch name (the one an agent works on), on the clipboard. */
export async function copyBranch(branch) {
  try {
    await navigator.clipboard.writeText(branch);
    toast.success('Copied the branch name', { description: branch });
  } catch (error) {
    toast.error('Could not copy the branch name', { description: error.message });
  }
}

/** The address of the task's page in pm (what a note turns into a chip), on the clipboard. */
export async function copyTaskUrl(taskId) {
  const url = `${window.location.origin}/tasks/${taskId}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success('Copied the task\'s URL', { description: url });
  } catch (error) {
    toast.error('Could not copy the URL', { description: error.message });
  }
}
