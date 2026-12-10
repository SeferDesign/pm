'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, FileText, FolderKanban, ListTodo, Plus, Search, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { paletteCommands } from '../lib/palette-commands.js';
import NewTaskDialog from './NewTaskDialog.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/** ⌘K (or Ctrl-K): find a task, project, client or notes file by name and go to it. */
export default function SearchPalette({ notesUrl }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [newTask, setNewTask] = useState(false);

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

  useEffect(() => {
    if (query.trim().length < 2) return undefined;
    let live = true;
    const timer = setTimeout(() => apiFetch(`/search?q=${encodeURIComponent(query.trim())}`).then((data) => live && setResults(data)).catch(() => {}), 150);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);

  const commands = paletteCommands(query);
  const found = results && query.trim().length >= 2 ? [
    ['Tasks', ListTodo, results.tasks.map((task) => ({ key: `t${task.id}`, label: task.title, hint: [task.client_name, task.project_name].filter(Boolean).join(' · '), href: `/tasks/${task.id}` }))],
    ['Projects', FolderKanban, results.projects.map((project) => ({ key: `p${project.id}`, label: project.name, hint: project.client_name, href: `/projects/${project.id}` }))],
    ['Clients', Users, results.clients.map((client) => ({ key: `c${client.id}`, label: client.name, hint: '', href: `/clients/${client.slug}` }))],
    ['Notes', FileText, results.notes.map((note) => ({ key: `n${note.file}`, label: note.title, hint: note.file, href: notesUrl?.(note.file), external: true }))]
  ] : [];
  const groups = [['Create', Plus, commands.Create], ['Go to', ArrowRight, commands['Go to']], ...found].filter(([, , items]) => items.length);
  const first = groups[0]?.[2][0];

  function go(item) {
    if (item?.action === 'new-task') {
      setOpen(false);
      setNewTask(true);
      return;
    }
    if (!item?.href) return;
    setOpen(false);
    if (item.external) window.location.assign(item.href);
    else router.push(item.href);
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} aria-label="Search">
        <Search aria-hidden="true" /> <span className="hidden sm:inline">Search</span> <kbd className="hidden rounded border border-border px-1 font-mono text-[10px] text-muted-foreground sm:inline">⌘K</kbd>
      </Button>
      <Dialog open={open} onOpenChange={(value) => { setOpen(value); if (!value) { setQuery(''); setResults(null); } }}>
        <DialogContent className="top-[20%] max-w-xl translate-y-0 gap-3 p-4">
          <DialogTitle className="sr-only">Search</DialogTitle>
          <DialogDescription className="sr-only">Find a task, project, client or notes file.</DialogDescription>
          <Input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks, projects, clients, notes…" aria-label="Search"
            onKeyDown={(event) => { if (event.key === 'Enter') go(first); }} />
          <div className="grid max-h-80 gap-3 overflow-auto">
            {groups.map(([title, Icon, items]) => (
              <section key={title} className="grid gap-1">
                <h3 className="px-1 text-xs font-medium text-muted-foreground">{title}</h3>
                {items.map((item) => (
                  <button key={item.key} type="button" onClick={() => go(item)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.hint ? <span className="ml-auto truncate text-xs text-muted-foreground">{item.hint}</span> : null}
                  </button>
                ))}
              </section>
            ))}
            {query.trim().length >= 2 && results && !groups.length ? <p className="px-1 text-sm text-muted-foreground">Nothing found.</p> : null}
          </div>
        </DialogContent>
      </Dialog>
      <NewTaskDialog open={newTask} onOpenChange={setNewTask} />
    </>
  );
}
