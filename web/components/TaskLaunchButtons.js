'use client';

import { useState } from 'react';
import { Clipboard, Code, Pencil, Rocket, Rows3, SquareTerminal } from 'lucide-react';
import { copyPrompt, launch } from '../lib/launch.js';
import LaunchDialog from './LaunchDialog.js';
import { Button } from './ui/button.js';

/** Every way to start work on one task, spelled out for its detail page. */
export default function TaskLaunchButtons({ task }) {
  const [editing, setEditing] = useState(false);
  const disabled = !task.project_repo_path;
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  const open = (task.subtasks || []).filter((subtask) => subtask.state !== 'done');
  return (
    <>
      {/* pm switches to a thread it started for this task if that is still open; otherwise it starts one. */}
      <Button type="button" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 't3' })}>
        <Rocket aria-hidden="true" /> {task.threads?.length ? 'Open T3 thread' : 'Start T3 thread'}
      </Button>
      {task.threads?.length ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="Start another T3 thread for this task, in a new worktree"
          onClick={() => launch({ taskId: task.id, action: 't3', newThread: true })}>New thread</Button>
      ) : null}
      <Button type="button" variant="outline" size="sm" disabled={disabled} title="Edit the prompt, or pick a model, then start" onClick={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit & start</Button>
      {open.length ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="A thread of its own, in its own worktree, for each open subtask"
          onClick={() => open.forEach((subtask) => launch({ taskId: subtask.id, action: 't3' }))}>
          <Rows3 aria-hidden="true" /> Start {open.length} {open.length === 1 ? 'subtask' : 'subtasks'}
        </Button>
      ) : null}
      <LaunchDialog taskId={task.id} open={editing} onOpenChange={setEditing} />
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'rex' })}><SquareTerminal aria-hidden="true" /> Rex</Button>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => launch({ taskId: task.id, action: 'editor' })}><Code aria-hidden="true" /> Editor</Button>
      <Button type="button" variant="outline" size="sm" onClick={() => copyPrompt(task.id)}><Clipboard aria-hidden="true" /> Copy prompt</Button>
    </>
  );
}
