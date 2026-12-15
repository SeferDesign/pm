'use client';

import { useState } from 'react';
import { ChevronDown, Clock, Slash } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { sendThreadMessage } from '../lib/launch.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/**
 * Runs a skill in an agent thread in two clicks, without opening it: the skills you ran lately first, then all of them in a menu of their
 * own. Choosing one sends `/name` to the thread (the Message button is for adding words to it). The skills are read when the menu opens.
 */
export default function ThreadSkillMenu({ taskId, threadId }) {
  const [state, setState] = useState({ skills: null, recent: [], failed: false });

  function opened(open) {
    if (!open) return;
    apiFetch('/agent/skills')
      .then((data) => setState({ skills: data.skills || [], recent: data.recent || [], failed: false }))
      .catch(() => setState((previous) => ({ ...previous, skills: previous.skills || [], failed: true })));
  }

  const run = (skill) => sendThreadMessage({ taskId, threadId, text: `/${skill.name}` });
  const { skills, recent } = state;
  const byName = new Map((skills || []).map((skill) => [skill.name, skill]));
  const lately = recent.map((name) => byName.get(name)).filter(Boolean);
  const item = (skill, icon) => (
    <DropdownMenuItem key={skill.name} onSelect={() => run(skill)} title={skill.description || undefined}>
      {icon}<span className="grid min-w-0"><span className="truncate">/{skill.name}</span></span>
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu onOpenChange={opened}>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="shrink-0" title="Run a skill in this thread">
          <Slash aria-hidden="true" />Skill<ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {skills === null ? <DropdownMenuLabel>Loading…</DropdownMenuLabel> : null}
        {skills && !skills.length ? <DropdownMenuLabel className="whitespace-normal">No skills yet: pm agent lists the ones on your Mac a minute after it starts.</DropdownMenuLabel> : null}
        {skills?.length ? (
          <DropdownMenuGroups groups={[
            lately.length ? [<DropdownMenuLabel key="recent-label">Recent</DropdownMenuLabel>, ...lately.map((skill) => item(skill, <Clock aria-hidden="true" />))] : [],
            [
              <DropdownMenuSub key="all">
                <DropdownMenuSubTrigger><Slash aria-hidden="true" />All skills</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 w-72">{skills.map((skill) => item(skill, <Slash aria-hidden="true" />))}</DropdownMenuSubContent>
              </DropdownMenuSub>
            ]
          ]} />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
