'use client';

import { useState } from 'react';
import { Link2, MoreHorizontal, Rocket, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { canResearch, launch, research } from '../lib/launch.js';
import { agentAppLabels } from './agentApps.js';
import { ConnectDialog } from './ConnectThread.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/** Whether pm can reopen a thread for the task: it follows threads in T3 only, so another app has nothing to reopen. */
export const taskHasThread = (task) => Boolean(task.threads?.length) && task.agent_app === 't3';

/**
 * The buttons of the task's Agents section: the one that starts an agent (or opens the one already on the task), and a menu beside it for
 * the rarer ones: start another agent, or connect a thread that was started in T3 Code, not from here.
 */
export default function StartAgentButtons({ task }) {
  const [connecting, setConnecting] = useState(false);
  const router = useRouter();
  // A closed task (done, or not planned) has no work to start.
  if (task.state === 'done') return null;
  const disabled = !task.project_repos?.length;
  const repos = task.project_repos;
  const hasThread = taskHasThread(task);
  const appName = agentAppLabels[task.agent_app] || 'an agent';
  const title = disabled ? 'Set the project\'s repository folder first' : undefined;
  return (
    <div className="flex items-center gap-1">
      {/* In T3, pm switches to a thread it started for this task if that is still open; otherwise it starts an agent in a new worktree. */}
      <Button type="button" size="sm" disabled={disabled} title={title || `Starts in ${appName}, the app chosen in Settings or for this project`} onClick={() => launch({ taskId: task.id, repos, hasThread })}>
        <Rocket aria-hidden="true" /> {hasThread ? 'Open Agent' : 'Start Agent'}
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-8 text-muted-foreground" aria-label="More about agents" title="More about agents"><MoreHorizontal aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroups groups={[
            [hasThread ? <DropdownMenuItem key="new" disabled={disabled} onSelect={() => launch({ taskId: task.id, newThread: true, repos })}><Rocket /> Start a new agent</DropdownMenuItem> : null],
            // For a task that is not code: the AI looks it up on the web, comments the answer on the task and moves it to In Review.
            [canResearch(task) ? <DropdownMenuItem key="research" onSelect={() => research({ taskId: task.id, onStarted: () => router.refresh() })}><Search /> Research with AI</DropdownMenuItem> : null],
            [<DropdownMenuItem key="connect" onSelect={() => setConnecting(true)}><Link2 /> Add an existing thread…</DropdownMenuItem>]
          ]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {connecting ? <ConnectDialog taskId={task.id} onOpenChange={setConnecting} /> : null}
    </div>
  );
}
