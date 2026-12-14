'use client';

import { useState } from 'react';
import { Clipboard, Code, Pencil, Rocket, Rows3, SquareTerminal } from 'lucide-react';
import { chooseRepo, copyPrompt, launch } from '../lib/launch.js';
import { agentAppLabels } from './agentApps.js';
import LaunchDialog from './LaunchDialog.js';
import { Button } from './ui/button.js';

/** Every way to start work on one task, spelled out for its detail page. */
export default function TaskLaunchButtons({ task }) {
  const [editing, setEditing] = useState(false);
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
  // pm follows threads in T3 only: another app has nothing to reopen.
  const hasThread = Boolean(task.threads?.length) && task.agent_app === 't3';
  const appName = agentAppLabels[task.agent_app] || 'an agent';
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  const open = (task.subtasks || []).filter((subtask) => subtask.state !== 'done');
  // One question for all of them, not one per subtask.
  async function startSubtasks() {
    const asked = await chooseRepo(repos, 'agent');
    if (asked.chosen) open.forEach((subtask) => launch({ taskId: subtask.id, repo: asked.repo }));
  }
  return (
    <>
      {/* In T3, pm switches to a thread it started for this task if that is still open; otherwise it starts an agent in a new worktree. */}
      <Button type="button" size="sm" disabled={disabled} title={title || `Starts in ${appName}, the app chosen in Settings or for this project`} onClick={() => launch({ taskId: task.id, repos, hasThread })}>
        <Rocket aria-hidden="true" /> {hasThread ? 'Open Agent' : 'Start Agent'}
      </Button>
      {hasThread ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="Start another agent for this task, in a new worktree"
          onClick={() => launch({ taskId: task.id, newThread: true, repos })}>New agent</Button>
      ) : null}
      <Button type="button" variant="outline" size="sm" disabled={disabled} title="Edit the prompt, or pick the app or a model, then start" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit & start</Button>
      {open.length ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="An agent of its own, in its own worktree, for each open subtask"
          onClick={startSubtasks}>
          <Rows3 aria-hidden="true" /> Start {open.length} {open.length === 1 ? 'subtask' : 'subtasks'}
        </Button>
      ) : null}
      <LaunchDialog taskId={task.id} repos={repos} hasThread={hasThread} open={editing} onOpenChange={setEditing} />
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'terminal', repos })}><SquareTerminal aria-hidden="true" /> Open in terminal</Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'editor', repos })}><Code aria-hidden="true" /> Open in editor</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => copyPrompt(task.id)}><Clipboard aria-hidden="true" /> Copy prompt</Button>
    </>
  );
}
