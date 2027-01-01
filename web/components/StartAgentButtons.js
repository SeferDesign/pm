'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, MoonStar, Palette, Rocket, Search } from 'lucide-react';
import { canDesign, canResearch, design, launch, research } from '../lib/launch.js';
import { runTonight } from '../lib/overnight.js';
import { suggestedAgentType } from '../lib/agent-types.js';
import AgentSplitButton from './AgentSplitButton.js';
import { ConnectDialog } from './ConnectThread.js';
import { DropdownMenuItem } from '@seferdesign/ui';

/** Whether pm can reopen a thread for the task: it follows threads in T3 only, so another app has nothing to reopen. */
export const taskHasThread = (task) => Boolean(task.threads?.length) && task.agent_app === 't3';

/**
 * The button of the task's Agents section: one split button, as the new task form has. Its main action is the type of agent last started on
 * this task (else the project's choice, else coding where the project has a folder; see lib/agent-types.js): **Code** starts a coding
 * agent (or opens the one already on the task), **Research** has the AI look the task up and comment the answer, **Design** has it work in the
 * design tools connected in Settings (Doop, Figma…) and comment what it made (only while one is connected). The arrow at its end has the
 * other types, another coding agent, and connecting a thread that was started in T3 Code, not from here.
 */
export default function StartAgentButtons({ task, variant, className }) {
  const [connecting, setConnecting] = useState(false);
  const router = useRouter();
  // A closed task (done, or not planned) has no work to start.
  if (task.state === 'done') return null;
  const repos = task.project_repos;
  const canCode = Boolean(repos?.length);
  const canResearchHere = canResearch(task);
  const hasThread = taskHasThread(task);
  const canDesignHere = canDesign(task);
  const type = suggestedAgentType({ last: task.last_agent_type, canCode, canResearch: canResearchHere, canDesign: canDesignHere }) || 'coding';
  const noFolder = 'Set the project\'s repository folder first';
  const code = { label: hasThread ? 'Open agent' : 'Code', title: canCode ? 'Start an agent in a new worktree' : noFolder, run: () => launch({ taskId: task.id, repos, hasThread }) };
  const look = { label: 'Research', title: 'AI researches it, comments the answer and moves it to In Review', run: () => research({ taskId: task.id, onStarted: () => router.refresh() }) };
  const make = { label: 'Design', title: 'AI designs it in your design tools, comments the result and moves it to In Review', run: () => design({ taskId: task.id, onStarted: () => router.refresh() }) };
  const main = type === 'research' ? look : type === 'design' ? make : code;
  const icon = type === 'research' ? <Search aria-hidden="true" /> : type === 'design' ? <Palette aria-hidden="true" /> : <Rocket aria-hidden="true" />;
  return (
    <>
      <AgentSplitButton variant={variant} className={className} label={main.label} icon={icon} title={main.title} onClick={main.run} disabled={type === 'research' ? !canResearchHere : type === 'design' ? !canDesignHere : !canCode} menuDisabled={false} menuLabel="More about agents"
        groups={[
          [type !== 'coding' ? <DropdownMenuItem key="code" disabled={!canCode} onSelect={code.run}><Rocket /> {code.label}</DropdownMenuItem> : null,
          type !== 'research' && canResearchHere ? <DropdownMenuItem key="research" onSelect={look.run}><Search /> {look.label}</DropdownMenuItem> : null,
          type !== 'design' && canDesignHere ? <DropdownMenuItem key="design" onSelect={make.run}><Palette /> {make.label}</DropdownMenuItem> : null,
          hasThread ? <DropdownMenuItem key="new" disabled={!canCode} onSelect={() => launch({ taskId: task.id, newThread: true, repos })}><Rocket /> Start a new agent</DropdownMenuItem> : null],
          [canCode || canResearchHere ? <DropdownMenuItem key="tonight" onSelect={() => runTonight(task.id)}><MoonStar /> Run tonight…</DropdownMenuItem> : null],
          [<DropdownMenuItem key="connect" onSelect={() => setConnecting(true)}><Link2 /> Add an existing thread…</DropdownMenuItem>]
        ]} />
      {connecting ? <ConnectDialog taskId={task.id} onOpenChange={setConnecting} /> : null}
    </>
  );
}
