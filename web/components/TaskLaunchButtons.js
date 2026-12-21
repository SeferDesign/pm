'use client';

import { Clipboard, Code, Rows3, SquareTerminal } from 'lucide-react';
import { chooseRepo, copyPrompt, launch } from '../lib/launch.js';
import { Button } from '@seferdesign/ui';

/** The other ways to start work on one task, for its detail page (Start Agent itself is in the Agents section). */
export default function TaskLaunchButtons({ task }) {
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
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
      {open.length && !closed ? (
        <Button type="button" variant="outline" size="sm" disabled={disabled} title="An agent of its own, in its own worktree, for each open subtask"
          onClick={startSubtasks}>
          <Rows3 aria-hidden="true" /> Start {open.length} {open.length === 1 ? 'subtask' : 'subtasks'}
        </Button>
      ) : null}
      {/* Icons only, so they fit beside Done and Focus (Edit the prompt, then start is in the More menu). */}
      <Button type="button" variant="ghost" size="icon" className="ml-auto size-8 text-muted-foreground" disabled={disabled} title={title || 'Open in terminal'} aria-label="Open in terminal" onClick={() => launch({ taskId: task.id, action: 'terminal', repos })}><SquareTerminal aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" disabled={disabled} title={title || 'Open the repository in the editor'} aria-label="Open in editor" onClick={() => launch({ taskId: task.id, action: 'editor', repos })}><Code aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" title="Copy as a prompt" aria-label="Copy prompt" onClick={() => copyPrompt(task.id)}><Clipboard aria-hidden="true" /></Button>
    </>
  );
}
