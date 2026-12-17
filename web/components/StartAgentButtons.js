'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, Rocket, Search } from 'lucide-react';
import { canResearch, launch, research } from '../lib/launch.js';
import { suggestedAgentType } from '../lib/agent-types.js';
import AgentSplitButton from './AgentSplitButton.js';
import { ConnectDialog } from './ConnectThread.js';
import { DropdownMenuItem } from './ui/dropdown-menu.js';

/** Whether pm can reopen a thread for the task: it follows threads in T3 only, so another app has nothing to reopen. */
export const taskHasThread = (task) => Boolean(task.threads?.length) && task.agent_app === 't3';

/**
 * The button of the task's Agents section: one split button, as the new task form has. Its main action is the type of agent last started on
 * this task (else the project's choice, else coding where the project has a folder; see lib/agent-types.js): **Code** starts a coding
 * agent (or opens the one already on the task), **Research** has the AI look the task up and comment the answer. The arrow at its end has the
 * other type, another coding agent, and connecting a thread that was started in T3 Code, not from here.
 */
export default function StartAgentButtons({ task }) {
  const [connecting, setConnecting] = useState(false);
  const router = useRouter();
  // A closed task (done, or not planned) has no work to start.
  if (task.state === 'done') return null;
  const repos = task.project_repos;
  const canCode = Boolean(repos?.length);
  const canResearchHere = canResearch(task);
  const hasThread = taskHasThread(task);
  const type = suggestedAgentType({ last: task.last_agent_type, canCode, canResearch: canResearchHere }) || 'coding';
  const noFolder = 'Set the project\'s repository folder first';
  const code = { label: hasThread ? 'Open agent' : 'Code', title: canCode ? 'An agent in a new worktree, in the app chosen in Settings or for this project' : noFolder, run: () => launch({ taskId: task.id, repos, hasThread }) };
  const look = { label: 'Research', title: 'The AI looks the task up on the web, comments the answer on it and moves it to In Review', run: () => research({ taskId: task.id, onStarted: () => router.refresh() }) };
  const main = type === 'research' ? look : code;
  const icon = type === 'research' ? <Search aria-hidden="true" /> : <Rocket aria-hidden="true" />;
  return (
    <>
      <AgentSplitButton label={main.label} icon={icon} title={main.title} onClick={main.run} disabled={type === 'research' ? !canResearchHere : !canCode} menuDisabled={false} menuLabel="More about agents"
        groups={[
          [type === 'research'
            ? <DropdownMenuItem key="code" disabled={!canCode} onSelect={code.run}><Rocket /> {code.label}</DropdownMenuItem>
            : canResearchHere ? <DropdownMenuItem key="research" onSelect={look.run}><Search /> {look.label}</DropdownMenuItem> : null,
          hasThread ? <DropdownMenuItem key="new" disabled={!canCode} onSelect={() => launch({ taskId: task.id, newThread: true, repos })}><Rocket /> Start a new agent</DropdownMenuItem> : null],
          [<DropdownMenuItem key="connect" onSelect={() => setConnecting(true)}><Link2 /> Add an existing thread…</DropdownMenuItem>]
        ]} />
      {connecting ? <ConnectDialog taskId={task.id} onOpenChange={setConnecting} /> : null}
    </>
  );
}
