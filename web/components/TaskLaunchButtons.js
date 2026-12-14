'use client';

import { useState } from 'react';
import { Clipboard, Code, Pencil, Rows3, SquareTerminal } from 'lucide-react';
import { chooseRepo, copyPrompt, launch } from '../lib/launch.js';
import { taskHasThread } from './StartAgentButtons.js';
import LaunchDialog from './LaunchDialog.js';
import { Button } from './ui/button.js';

/** The other ways to start work on one task, for its detail page (Start Agent itself is in the Agents section). */
export default function TaskLaunchButtons({ task }) {
  const [editing, setEditing] = useState(false);
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
  const hasThread = taskHasThread(task);
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  const closed = task.state === 'done';
  const open = (task.subtasks || []).filter((subtask) => subtask.state !== 'done');
  // One question for all of them, not one per subtask.
  async function startSubtasks() {
    const asked = await chooseRepo(repos, 'agent');
    if (asked.chosen) open.forEach((subtask) => launch({ taskId: subtask.id, repo: asked.repo }));
  }
  return (
    <>
      {closed ? null : <Button type="button" variant="outline" size="sm" disabled={disabled} title="Edit the prompt, or pick the app or a model, then start" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit & start</Button>}
      {open.length && !closed ? (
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
