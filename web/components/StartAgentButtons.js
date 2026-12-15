'use client';

import { Rocket } from 'lucide-react';
import { launch } from '../lib/launch.js';
import { agentAppLabels } from './agentApps.js';
import { Button } from './ui/button.js';

/** Whether pm can reopen a thread for the task: it follows threads in T3 only, so another app has nothing to reopen. */
export const taskHasThread = (task) => Boolean(task.threads?.length) && task.agent_app === 't3';

/** Start an agent for a task (or open the one already on it), and start another beside it: the buttons of the task's Agents section. */
export default function StartAgentButtons({ task }) {
  // A closed task (done, or not planned) has no work to start.
  if (task.state === 'done') return null;
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
  const hasThread = taskHasThread(task);
  const appName = agentAppLabels[task.agent_app] || 'an agent';
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  return (
    <>
      {/* In T3, pm switches to a thread it started for this task if that is still open; otherwise it starts an agent in a new worktree. */}
      <Button type="button" size="sm" disabled={disabled} title={title || `Starts in ${appName}, the app chosen in Settings or for this project`} onClick={() => launch({ taskId: task.id, repos, hasThread })}>
        <Rocket aria-hidden="true" /> {hasThread ? 'Open Agent' : 'Start Agent'}
      </Button>
      {hasThread ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="Start another agent for this task, in a new worktree"
          onClick={() => launch({ taskId: task.id, newThread: true, repos })}>Start a New Agent</Button>
      ) : null}
    </>
  );
}
