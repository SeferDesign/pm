'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, BellRing, Bookmark, CalendarClock, CalendarDays, Check, CircleDot, Copy, FolderKanban, History, ListTodo, Moon, MoonStar, Plus, Sunrise, Target, Terminal, UserPlus, Users } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { canChangeDueDate, canChangeStatus, formatDate, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { recentTasks } from '../lib/recent.js';
import { snoozeBack, statusBack } from '../lib/task-undo.js';
import { markActed } from './useLeaving.js';
import { launch } from '../lib/launch.js';
import { runTonight } from '../lib/overnight.js';
import { attentionLists, paletteCommands, taskItem, viewCommands } from '../lib/palette-commands.js';
import NewTaskDialog from './NewTaskDialog.js';
import { CommandPalette } from '@seferdesign/ui';

/** What ⌘K on a task's line offers, without leaving the keyboard. */
function taskActions(task) {
  const now = today();
  return [
    task.state !== 'done' && task.kind !== 'pr' && canChangeStatus(task) ? { key: 'done', label: 'Mark done', icon: Check, change: { status: 'done' }, said: 'Marked done', back: statusBack(task) } : null,
    ...(task.state === 'done' ? [] : [
      { key: 'snooze-day', label: 'Snooze until tomorrow', icon: Moon, change: { snooze: addDays(now, 1) }, said: 'Snoozed', back: snoozeBack(task) },
      { key: 'snooze-week', label: 'Snooze until next Monday', icon: Moon, change: { snooze: nextMonday(now) }, said: 'Snoozed', back: snoozeBack(task) }
    ]),
    ...(task.state !== 'done' && canChangeDueDate(task) ? [['today', 'Due today', CalendarDays, now], ['tomorrow', 'Due tomorrow', Sunrise, addDays(now, 1)], ['monday', 'Due next Monday', CalendarDays, nextMonday(now)]]
      .map(([key, label, icon, day]) => ({ key: `due-${key}`, label, icon, change: { due_date: day }, said: label, back: [{ due_date: task.due_date ?? null }] })) : []),
    task.state === 'done' ? null : { key: 'focus', label: task.focus ? 'Remove from focus' : 'Add to focus', icon: Target, change: { focus: !task.focus }, said: task.focus ? 'Removed from focus' : 'Added to focus', back: [{ focus: Boolean(task.focus) }] },
    task.state === 'done' || task.kind === 'pr' ? null : { key: 'tonight', label: 'Run tonight', icon: MoonStar, tonight: true },
    { key: 'copy', label: 'Copy URL', icon: Copy, copy: task.url || `${window.location.origin}/tasks/${task.id}` }
  ].filter(Boolean);
}

const commandIcons = { 'new-task': Plus, 'new-query': Plus, 'add-client': UserPlus };

const attentionIcons = { 'Needs you': BellRing, Focus: Target, 'Due or planned': CalendarClock, 'In progress': CircleDot };

/**
 * ⌘K (or Ctrl-K): the Mac launcher, in the browser. ↩ opens a line; ⌘↩ (or Ctrl-↩) on a task starts an agent. Before you type it lists what needs you (agents waiting, focus, due or
 * planned, in progress) and a few commands, ⌘K on a task lists what to do with it, typing finds tasks, projects, clients, commands and pages. It wraps the
 * shell; the box that opens it is the sidebar's (`CommandPaletteTrigger`).
 */
export default function SearchPalette({ children }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [attention, setAttention] = useState([]);
  const [views, setViews] = useState([]);
  const [queuedTonight, setQueuedTonight] = useState(0);
  // The New task form: false, or what it starts with (`{ title }` from what was typed).
  const [newTask, setNewTask] = useState(false);
  // The task ⌘K was pressed on: the palette lists what can be done with it.
  const [acting, setActing] = useState(null);
  const [recent, setRecent] = useState([]);
  const [whole, setWhole] = useState(null);
  useEffect(() => {
    setWhole(null);
    if (!acting) return undefined;
    let live = true;
    apiFetch(`/tasks/${acting.id}`).then((found) => live && setWhole(found)).catch((error) => toast.error('Could not read the task', { description: error.message }));
    return () => { live = false; };
  }, [acting]);

  // What needs you is read each time the palette opens; what was read last time is shown meanwhile, so it never opens empty.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setRecent(recentTasks());
    Promise.all([apiFetch('/overview'), apiFetch('/tasks?scheduled=true&limit=200')])
      .then(([overview, scheduled]) => live && setAttention(attentionLists({ overview, scheduled, today: today() })))
      .catch(() => {});
    // Read again each time, so a view saved a moment ago (or on another device) is here.
    apiFetch('/overnight').then((found) => live && setQueuedTonight((found.runs || []).filter((run) => run.status === 'queued').length)).catch(() => {});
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
    ['Projects', FolderKanban, results.projects.map((project) => ({ key: `p${project.id}`, label: project.name, hint: [project.client_abbreviation || project.client_name, project.target_date && `Target ${formatDate(project.target_date)}`].filter(Boolean).join(', '), href: `/projects/${project.id}` }))],
    ['Clients', Users, results.clients.map((client) => ({ key: `c${client.id}`, label: client.name, href: `/clients/${client.slug}` }))]
  ] : [];
  const listed = new Set(attention.flatMap(([, items]) => items.map((item) => item.task?.id)));
  // Before you type: what is on now, what you opened last, then the commands.
  const all = query.trim() ? [
    ['Actions', Terminal, commands.Actions],
    ['Saved views', Bookmark, viewCommands(views, query)],
    ['Go to', ArrowRight, commands['Go to']],
    ...found,
    ['New', Plus, [{ key: 'new-query', label: `New task “${query.trim()}”`, action: 'new-task', title: query.trim() }]]
  ] : [
    ...attention.map(([title, items]) => [title, attentionIcons[title], items]),
    ['Tonight', MoonStar, queuedTonight ? [{ key: 'tonight-queue', label: `${queuedTonight} queued for tonight`, href: '/#tonight' }] : []],
    ['Recent', History, recent.filter((task) => !listed.has(task.id)).map(taskItem('r'))],
    ['Actions', Terminal, commands.Actions],
    ['Saved views', Bookmark, viewCommands(views, query)]
  ];
  // A line carries only part of its task (a Recent one has no due date), so actions wait for the whole of it: Undo is built from it.
  const groups = (acting ? [[acting.title, Terminal, (whole?.id === acting.id ? taskActions(whole) : []).filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()))]] : all).filter(([, , items]) => items.length);
  // The palette has one action a line, so ⌘↩ is taken here, before it reads the ↩.
  const lines = groups.flatMap(([, , list]) => list);
  const linesRef = useRef(lines);
  linesRef.current = lines;
  useEffect(() => {
    if (!open) return undefined;
    function onKeyDown(event) {
      const selected = () => linesRef.current.find((item) => item.key === document.querySelector('[data-slot="command-palette"] [cmdk-item][data-selected="true"]')?.getAttribute('data-value'));
      // ⌘K on a task's line lists its actions (elsewhere it closes the palette, as ever).
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        const task = selected()?.task;
        if (!task) return;
        event.preventDefault();
        event.stopPropagation();
        setActing(task);
        setQuery('');
        return;
      }
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
      const agent = selected()?.agent;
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

  // Kept the same between renders, so the form is not filled in again as you type.
  const newTitle = useMemo(() => (newTask?.title ? { title: newTask.title } : null), [newTask]);

  async function act(item, task) {
    if (item.tonight) {
      runTonight(task.id);
      return;
    }
    try {
      if (item.copy) {
        await navigator.clipboard.writeText(item.copy);
        toast.success('Copied');
        return;
      }
      const send = async (body) => {
        await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body });
        markActed([task.id]);
        router.refresh();
      };
      await send(item.change);
      const undo = async () => { for (const step of item.back) await send(step); };
      toast.success(item.said, { action: { label: 'Undo', onClick: () => undo().catch((error) => toast.error('Could not undo that', { description: error.message })) } });
    } catch (error) {
      toast.error('Could not do that', { description: error.message });
    }
  }

  async function go(item) {
    if (acting) {
      await act(item, whole);
      return;
    }
    if (item.action === 'new-task') {
      setNewTask({ title: item.title || '' });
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
        onOpenChange={(value) => { setOpen(value); if (!value) { setResults(null); setTimeout(() => setActing(null)); } }}
        query={query}
        onQueryChange={setQuery}
        groups={groups.map(([heading, Icon, list]) => ({ heading, items: list.map((item) => ({ ...item, icon: item.icon || commandIcons[item.key] || Icon, detail: item.hint })) }))}
        onSelect={go}
        loading={typed && !results && !groups.length}
        placeholder="Search or do anything"
        description="Find a task, project, client, or run a command. Use the up and down arrows to move, Enter to choose, Command or Control with Enter to start an agent on a task, and Command or Control with K for a task’s actions."
      >
        {children}
      </CommandPalette>
      <NewTaskDialog open={Boolean(newTask)} onOpenChange={setNewTask} initial={newTitle} />
    </>
  );
}
