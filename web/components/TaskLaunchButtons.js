'use client';

import { useState } from 'react';
import { Clipboard, Code, Pencil, Rocket, Rows3, SquareTerminal } from 'lucide-react';
import { chooseRepo, copyPrompt, launch } from '../lib/launch.js';
import LaunchDialog from './LaunchDialog.js';
import { Button } from './ui/button.js';

/** Every way to start work on one task, spelled out for its detail page. */
export default function TaskLaunchButtons({ task }) {
  const [editing, setEditing] = useState(false);
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
  const hasThread = Boolean(task.threads?.length);
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  const open = (task.subtasks || []).filter((subtask) => subtask.state !== 'done');
  // One question for all of them, not one per subtask.
  async function startSubtasks() {
    const asked = await chooseRepo(repos, 't3');
    if (asked.chosen) open.forEach((subtask) => launch({ taskId: subtask.id, action: 't3', repo: asked.repo }));
  }
  return (
    <>
      {/* pm switches to a thread it started for this task if that is still open; otherwise it starts one. */}
      <Button type="button" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 't3', repos, hasThread })}>
        <Rocket aria-hidden="true" /> {task.threads?.length ? 'Open T3 thread' : 'Start T3 thread'}
      </Button>
      {task.threads?.length ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="Start another T3 thread for this task, in a new worktree"
          onClick={() => launch({ taskId: task.id, action: 't3', newThread: true, repos })}>New thread</Button>
      ) : null}
      <Button type="button" variant="outline" size="sm" disabled={disabled} title="Edit the prompt, or pick a model, then start" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit & start</Button>
      {open.length ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="A thread of its own, in its own worktree, for each open subtask"
          onClick={startSubtasks}>
          <Rows3 aria-hidden="true" /> Start {open.length} {open.length === 1 ? 'subtask' : 'subtasks'}
        </Button>
      ) : null}
      <LaunchDialog taskId={task.id} repos={repos} hasThread={hasThread} open={editing} onOpenChange={setEditing} />
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'rex', repos })}><SquareTerminal aria-hidden="true" /> Rex</Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'editor', repos })}><Code aria-hidden="true" /> Editor</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => copyPrompt(task.id)}><Clipboard aria-hidden="true" /> Copy prompt</Button>
    </>
  );
}
