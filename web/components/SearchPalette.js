'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BellRing, Bookmark, CalendarClock, CircleDot, FolderKanban, ListTodo, Plus, Search, Target, Terminal, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { formatDate, today } from '../lib/format.js';
import { attentionLists, paletteCommands, viewCommands } from '../lib/palette-commands.js';
import NewTaskDialog from './NewTaskDialog.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

const attentionIcons = { 'Needs you': BellRing, Focus: Target, 'Due or planned': CalendarClock, 'In progress': CircleDot };

/**
 * ⌘K (or Ctrl-K): the Mac launcher, in the browser. Before you type it lists what needs you (agents waiting, focus, due or
 * planned, in progress) and a few commands; typing finds tasks, projects, clients, commands and pages. ↑ and ↓
 * move, ↩ acts, esc closes.
 */
export default function SearchPalette() {
  const router = useRouter();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [attention, setAttention] = useState([]);
  const [views, setViews] = useState([]);
  const [newTask, setNewTask] = useState(false);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // What needs you is read each time the palette opens; what was read last time is shown meanwhile, so it never opens empty.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    Promise.all([apiFetch('/overview'), apiFetch('/tasks?scheduled=true&limit=200')])
      .then(([overview, scheduled]) => live && setAttention(attentionLists({ overview, scheduled, today: today() })))
      .catch(() => {});
    // Read again each time, so a view saved a moment ago (or on another device) is here.
    apiFetch('/preferences').then((preferences) => live && setViews(preferences?.saved_views || [])).catch(() => {});
    return () => { live = false; };
  }, [open]);

  useEffect(() => {
    if (query.trim().length < 2) return undefined;
    let live = true;
    const timer = setTimeout(() => apiFetch(`/search?q=${encodeURIComponent(query.trim())}`).then((data) => live && setResults(data)).catch(() => {}), 150);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);

  const commands = paletteCommands(query);
  const typed = query.trim().length >= 2;
  const found = results && typed ? [
    ['Tasks', ListTodo, results.tasks.map((task) => ({ key: `t${task.id}`, label: task.title, hint: [task.client_name, task.project_name].filter(Boolean).join(' · '), href: `/tasks/${task.id}` }))],
    ['Projects', FolderKanban, results.projects.map((project) => ({ key: `p${project.id}`, label: project.name, hint: [project.client_name, project.target_date && `Target ${formatDate(project.target_date)}`].filter(Boolean).join(' · '), href: `/projects/${project.id}` }))],
    ['Clients', Users, results.clients.map((client) => ({ key: `c${client.id}`, label: client.name, hint: '', href: `/clients/${client.slug}` }))]
  ] : [];
  const groups = [
    ['Create', Plus, commands.Create],
    ['Saved views', Bookmark, viewCommands(views, query)],
    ['Commands', Terminal, commands.Commands],
    ...(query.trim() ? [['Go to', ArrowRight, commands['Go to']]] : attention.map(([title, items]) => [title, attentionIcons[title], items])),
    ...found
  ].filter(([, , items]) => items.length);
  const items = groups.flatMap(([, , list]) => list);
  const current = items[Math.min(active, items.length - 1)];
  const optionId = (item) => `${listId}-${item.key}`;

  // The first match is the one ↩ acts on until you move; a new search or a new list starts over at the top.
  useEffect(() => { setActive(0); }, [query, results]);
  const currentKey = current?.key;
  useEffect(() => {
    if (open && currentKey) document.getElementById(`${listId}-${currentKey}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, currentKey, listId]);

  async function go(item) {
    if (!item) return;
    if (item.action === 'new-task') {
      setOpen(false);
      setNewTask(true);
      return;
    }
    if (item.action === 'sync') {
      setOpen(false);
      if (await syncSources()) router.refresh();
      return;
    }
    if (!item.href) return;
    setOpen(false);
    if (item.external) window.location.assign(item.href);
    else router.push(item.href);
  }

  function onKeyDown(event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      go(current);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length) setActive((value) => (Math.min(value, items.length - 1) + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} aria-label="Search">
        <Search aria-hidden="true" /> <span className="hidden sm:inline">Search</span> <kbd className="hidden rounded border border-border px-1 font-mono text-[10px] text-muted-foreground sm:inline">⌘K</kbd>
      </Button>
      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) { setQuery(''); setResults(null); } }}>
        <DialogContent draggable className="top-[20%] max-w-xl translate-y-0 gap-3 p-4">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Find a task, project, client, or run a command. Use the up and down arrows to move and Enter to choose.</DialogDescription>
          <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks, projects, clients…" aria-label="Search"
            role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={current ? optionId(current) : undefined}
            onKeyDown={onKeyDown} />
          <div id={listId} role="listbox" aria-label="Results" className="grid max-h-80 gap-3 overflow-auto">
            {groups.map(([title, Icon, list]) => (
              <div key={title} role="group" aria-label={title} className="grid gap-1">
                <h3 className="px-1 text-xs font-medium text-muted-foreground" aria-hidden="true">{title}</h3>
                {list.map((item) => (
                  <button key={item.key} id={optionId(item)} type="button" role="option" tabIndex={-1} aria-selected={item === current} onClick={() => go(item)} onMouseMove={() => setActive(items.indexOf(item))}
                    className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${item === current ? 'bg-accent' : ''}`}>
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.hint ? <span className="ml-auto truncate text-xs text-muted-foreground">{item.hint}</span> : null}
                  </button>
                ))}
              </div>
            ))}
            {typed && results && !groups.length ? <p className="px-1 text-sm text-muted-foreground" role="status">Nothing found.</p> : null}
          </div>
          <p className="px-1 text-xs text-muted-foreground" aria-hidden="true">↑↓ to move · Enter to open · Esc to close</p>
        </DialogContent>
      </Dialog>
      <NewTaskDialog open={newTask} onOpenChange={setNewTask} />
    </>
  );
}
