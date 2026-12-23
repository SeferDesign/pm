'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BellRing, Bookmark, CalendarClock, CircleDot, FolderKanban, ListTodo, Plus, Target, Terminal, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { formatDate, today } from '../lib/format.js';
import { launch } from '../lib/launch.js';
import { attentionLists, paletteCommands, taskItem, viewCommands } from '../lib/palette-commands.js';
import NewTaskDialog from './NewTaskDialog.js';
import { CommandPalette } from '@seferdesign/ui';

const attentionIcons = { 'Needs you': BellRing, Focus: Target, 'Due or planned': CalendarClock, 'In progress': CircleDot };

/**
 * ⌘K (or Ctrl-K): the Mac launcher, in the browser. ↩ opens a line; ⌘↩ (or Ctrl-↩) on a task starts an agent. Before you type it lists what needs you (agents waiting, focus, due or
 * planned, in progress) and a few commands; typing finds tasks, projects, clients, commands and pages. It wraps the
 * shell; the box that opens it is the sidebar's (`CommandPaletteTrigger`).
 */
export default function SearchPalette({ children }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [attention, setAttention] = useState([]);
  const [views, setViews] = useState([]);
  const [newTask, setNewTask] = useState(false);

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
    ['Tasks', ListTodo, results.tasks.map(taskItem('t'))],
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
  // The palette has one action a line, so ⌘↩ is taken here, before it reads the ↩.
  const lines = groups.flatMap(([, , list]) => list);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event) {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
      const key = document.querySelector('[data-slot="command-palette"] [cmdk-item][data-selected="true"]')?.getAttribute('data-value');
      const agent = linesRef.current.find((item) => item.key === key)?.agent;
      if (!agent) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setQuery('');
      setResults(null);
      launch({ ...agent, onStarted: () => router.refresh() });
    }
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [open, router]);

  async function go(item) {
    if (item.action === 'new-task') {
      setNewTask(true);
      return;
    }
    if (item.action === 'sync') {
      if (await syncSources()) router.refresh();
      return;
    }
    if (!item.href) return;
    if (item.external) window.location.assign(item.href);
    else router.push(item.href);
  }

  return (
    <>
      <CommandPalette
        open={open}
        onOpenChange={(value) => { setOpen(value); if (!value) setResults(null); }}
        query={query}
        onQueryChange={setQuery}
        groups={groups.map(([heading, Icon, list]) => ({ heading, items: list.map((item) => ({ ...item, icon: Icon, detail: item.hint })) }))}
        onSelect={go}
        loading={typed && !results && !groups.length}
        placeholder="Search tasks, projects, clients…"
        description="Find a task, project, client, or run a command. Use the up and down arrows to move, Enter to choose, and Command or Control with Enter to start an agent on a task."
      >
        {children}
      </CommandPalette>
      <NewTaskDialog open={newTask} onOpenChange={setNewTask} />
    </>
  );
}
