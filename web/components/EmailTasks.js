'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, Link2, ListPlus, Mail, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { plural, timeAgo } from '../lib/format.js';
import NewTaskDialog from './NewTaskDialog.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { Input } from './ui/input.js';

/** Connect a conversation to a task that is already there. Returns whether it worked. */
export async function linkTask(email, taskId) {
  try {
    await apiFetch(`/email/${email.account_id}/${email.id}/tasks`, { method: 'POST', body: { task_id: taskId } });
    toast.success('Connected the email to the task');
    return true;
  } catch (error) {
    toast.error('Could not connect that', { description: error.message });
    return false;
  }
}

/** Take the connection away (the task and the email stay). Returns whether it worked. */
export async function unlinkTask(email, taskId) {
  try {
    await apiFetch(`/email/${email.account_id}/${email.id}/tasks/${taskId}`, { method: 'DELETE' });
    return true;
  } catch (error) {
    toast.error('Could not disconnect that', { description: error.message });
    return false;
  }
}

/** The tasks an email is connected to, as chips that open the task, each with a way to disconnect it. */
export function EmailTaskChips({ email, tasks, onChange }) {
  if (!tasks?.length) return null;
  return (
    <ul className="flex flex-wrap items-center gap-1.5" aria-label="Tasks connected to this email">
      {tasks.map((task) => (
        <li key={task.id} className="flex max-w-full items-center rounded-full border border-border bg-muted/40 text-xs">
          <Link href={`/tasks/${task.id}`} className="flex min-w-0 items-center gap-1.5 rounded-l-full py-1 pl-2.5 pr-1 hover:underline" title={task.client ? `${task.title} (${task.client})` : task.title}>
            <ListPlus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{task.title}</span>
          </Link>
          <button type="button" className="rounded-r-full px-1.5 py-1 text-muted-foreground hover:text-foreground" aria-label={`Disconnect ${task.title}`} title="Disconnect: the task and the email stay"
            onClick={async () => { if (await unlinkTask(email, task.id)) onChange(); }}><X className="size-3" aria-hidden="true" /></button>
        </li>
      ))}
    </ul>
  );
}

/** Pick one of your tasks (search by title or id) and connect it. */
function LinkTaskDialog({ email, onClose, onLinked }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const text = query.trim();
    if (text.length < 2) { setFound([]); return undefined; }
    let live = true;
    const timer = setTimeout(() => apiFetch(`/search?q=${encodeURIComponent(text)}`).then((data) => live && setFound(data.tasks || [])).catch(() => {}), 150);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-lg">
        <div className="grid gap-1 pr-6">
          <DialogTitle>Connect to a task</DialogTitle>
          <DialogDescription>Find the task “{email.subject}” belongs to. It then shows on the task, and the next email from these people suggests its client.</DialogDescription>
        </div>
        <Input value={query} onChange={(event) => setQuery(event.target.value)} autoFocus aria-label="Search tasks" placeholder="Search tasks by title or id…" />
        <ul className="grid max-h-72 gap-1 overflow-y-auto">
          {found.map((task) => (
            <li key={task.id}>
              <button type="button" disabled={busy} className="flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"
                onClick={async () => { setBusy(true); if (await linkTask(email, task.id)) onLinked(); else setBusy(false); }}>
                <span>{task.title}</span>
                <span className="text-xs text-muted-foreground">{[task.client_name, task.project_name, task.external_id, task.state === 'done' ? 'Done' : null].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
          {query.trim().length >= 2 && !found.length ? <li className="px-2 py-1.5 text-sm text-muted-foreground">No tasks match.</li> : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Make a task from an email, or connect it to one you already have (SDC-255). Create opens the New Task form with the subject, who it is from and
 * a link to it at Gmail, on the client its addresses point to (and why, with the other likely ones to pick instead); once the task is made it is connected to the
 * email. `onLinked` runs after either, so the tasks shown are read again. `labeled` is a button that says "Task".
 */
export default function EmailTaskMenu({ email, onLinked, labeled = true, size = 'sm', disabled = false }) {
  const [draft, setDraft] = useState(null);
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function create() {
    setBusy(true);
    try {
      const found = await apiFetch(`/email/${email.account_id}/${email.id}/task`);
      setDraft({ title: found.title, body: found.body, client: found.client?.slug || null, hint: found.client?.reason || null, alternatives: found.alternatives || [] });
    } catch (error) {
      toast.error('Could not read that email', { description: error.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size={size} disabled={disabled || busy} title="Make a task from this email, or connect it to a task">
            <ListPlus aria-hidden="true" /> {labeled ? 'Task' : null} <ChevronDown className="size-3" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuGroups groups={[[
            <DropdownMenuItem key="create" onSelect={create}><ListPlus /> Create a task from this email…</DropdownMenuItem>,
            <DropdownMenuItem key="link" onSelect={() => setLinking(true)}><Link2 /> Connect to an existing task…</DropdownMenuItem>
          ]]} />
        </DropdownMenuContent>
      </DropdownMenu>
      {draft ? (
        <NewTaskDialog key={email.id} open onOpenChange={(next) => { if (!next) setDraft(null); }} initial={draft}
          onCreated={async (task) => { if (await linkTask(email, task.id)) onLinked?.(); }} />
      ) : null}
      {linking ? <LinkTaskDialog email={email} onClose={() => setLinking(false)} onLinked={() => { setLinking(false); onLinked?.(); }} /> : null}
    </>
  );
}

/** A task's page: the emails it was made from or connected to (SDC-255), each opening in Gmail. */
export function TaskEmails({ emails }) {
  if (!emails?.length) return null;
  return (
    <section className="grid gap-2" data-testid="task-emails">
      <div className="section-heading"><h2>Emails<span className="ml-1.5 text-sm font-normal text-muted-foreground">{emails.length}</span></h2></div>
      <ul className="grid gap-1.5" aria-label={plural(emails.length, 'email')}>
        {emails.map((email) => (
          <li key={email.id} className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-sm">
            <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <a href={`https://mail.google.com/mail/u/${encodeURIComponent(email.account_label || '')}/#all/${email.thread_id}`} target="_blank" rel="noreferrer" className="font-medium hover:underline">{email.subject || '(no subject)'}</a>
              <p className="text-xs text-muted-foreground">{[email.from_name || email.from_email, timeAgo(email.created_at) === 'never' ? null : `connected ${timeAgo(email.created_at)}`].filter(Boolean).join(' · ')}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
