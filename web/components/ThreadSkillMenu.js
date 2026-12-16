'use client';

import { useMemo, useState } from 'react';
import { Clock, Search, Slash } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { sendThreadMessage } from '../lib/launch.js';
import { matchSkills } from '../lib/skills.js';
import { cn } from '../lib/utils.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { Input } from './ui/input.js';

/**
 * Runs a skill in an agent thread in two clicks, without opening it: the skills you ran lately first, then all of them in a menu of their
 * own. Choosing one sends `/name` to the thread (the Message button is for adding words to it). The skills are read when the menu opens.
 */
export default function ThreadSkillMenu({ taskId, threadId }) {
  const [state, setState] = useState({ skills: null, recent: [], failed: false });
  const [picking, setPicking] = useState(false);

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
    <>
      <DropdownMenu onOpenChange={opened}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" title="Run a skill in this thread" aria-label="Run a skill in this thread">
            <Slash aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {skills === null ? <DropdownMenuLabel>Loading…</DropdownMenuLabel> : null}
          {skills && !skills.length ? <DropdownMenuLabel className="whitespace-normal">No skills yet: pm agent lists the ones on your Mac a minute after it starts.</DropdownMenuLabel> : null}
          {skills?.length ? (
            <DropdownMenuGroups groups={[
              lately.length ? [<DropdownMenuLabel key="recent-label">Recent</DropdownMenuLabel>, ...lately.map((skill) => item(skill, <Clock aria-hidden="true" />))] : [],
              [<DropdownMenuItem key="all" onSelect={() => setPicking(true)}><Search aria-hidden="true" />All skills…</DropdownMenuItem>]
            ]} />
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {picking ? <SkillPicker skills={skills || []} onPick={run} onOpenChange={setPicking} /> : null}
    </>
  );
}

/** Every skill, searched as you type (by name, then description). Arrows move, Enter runs the highlighted one. */
function SkillPicker({ skills, onPick, onOpenChange }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const shown = useMemo(() => matchSkills(skills, query.trim().replace(/^\//, ''), 200), [skills, query]);
  const current = Math.min(active, shown.length - 1);
  const pick = (skill) => { onOpenChange(false); onPick(skill); };

  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => (event.key === 'ArrowDown' ? Math.min(index + 1, shown.length - 1) : Math.max(index - 1, 0)));
    } else if (event.key === 'Enter' && shown[current]) {
      event.preventDefault();
      pick(shown[current]);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogTitle>Run a skill</DialogTitle>
        <DialogDescription>Choose one to send it to the thread. {skills.length} on your Mac.</DialogDescription>
        <Input
          autoFocus
          value={query}
          aria-label="Search skills"
          placeholder="Search skills"
          role="combobox"
          aria-expanded="true"
          aria-controls="skill-picker-list"
          aria-autocomplete="list"
          aria-activedescendant={shown.length ? `skill-picker-${current}` : undefined}
          autoComplete="off"
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        <ul id="skill-picker-list" role="listbox" aria-label="Skills" className="max-h-72 overflow-auto rounded-md border border-border py-1 text-sm">
          {shown.map((skill, index) => (
            <li key={skill.name} id={`skill-picker-${index}`} role="option" aria-selected={index === current}
              className={cn('grid cursor-pointer gap-0.5 px-3 py-1.5', index === current && 'bg-accent text-accent-foreground')}
              onMouseEnter={() => setActive(index)} onMouseDown={(event) => { event.preventDefault(); pick(skill); }}>
              <span className="font-medium">/{skill.name}</span>
              {skill.description ? <span className="line-clamp-1 text-xs text-muted-foreground">{skill.description}</span> : null}
            </li>
          ))}
          {!shown.length ? <li className="px-3 py-2 text-muted-foreground">No skill matches.</li> : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
