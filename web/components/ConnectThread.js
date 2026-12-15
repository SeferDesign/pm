'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link2, Unlink } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';

/**
 * Connects an agent thread that already exists in T3 Code to the task: paste its id or its link. pm then follows it as it does the ones it
 * started (what it is doing, its pull request, its screenshots, a notification when it needs you).
 */
export function ConnectThreadButton({ taskId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)} title="Connect an agent thread that already exists in T3 Code">
        <Link2 aria-hidden="true" />Add Existing Thread
      </Button>
      {open ? <ConnectDialog taskId={taskId} onOpenChange={setOpen} /> : null}
    </>
  );
}

function ConnectDialog({ taskId, onOpenChange }) {
  const router = useRouter();
  const [thread, setThread] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const ready = Boolean(thread.trim()) && !busy;

  async function connect(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setProblem('');
    try {
      const added = await apiFetch(`/tasks/${taskId}/threads`, { method: 'POST', body: { thread: thread.trim() } });
      toast.success(added.message || 'Connected the thread');
      onOpenChange(false);
      router.refresh();
    } catch (error) {
      setProblem(error.message);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Add an existing thread</DialogTitle>
        <DialogDescription>
          Connect an agent thread you already have in T3 Code to this task. pm follows it as if it had started it: what it is doing, its pull request and its screenshots, and a notification when it needs you.
        </DialogDescription>
        <form className="grid gap-3" onSubmit={connect}>
          <label className="grid gap-1.5 text-sm font-medium">
            Thread id or link
            <Input
              autoFocus
              value={thread}
              placeholder="A thread id, or https://app.t3.codes/threads/…"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={problem ? true : undefined}
              onChange={(event) => { setThread(event.target.value); setProblem(''); }}
            />
            <span className="text-xs font-normal text-muted-foreground">Copy it from T3 Code, or with <code>t3 thread list</code> on your Mac.</span>
          </label>
          {problem ? <p role="alert" className="text-sm text-destructive">{problem}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!ready}><Link2 aria-hidden="true" />{busy ? 'Connecting…' : 'Connect'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Disconnects a thread that was connected by hand (a thread pm started stays). */
export function DisconnectThreadButton({ taskId, id }) {
  const router = useRouter();
  async function disconnect() {
    try {
      await apiFetch(`/tasks/${taskId}/threads/${id}`, { method: 'DELETE' });
      toast.success('Disconnected the thread');
      router.refresh();
    } catch (error) {
      toast.error('Could not disconnect the thread', { description: error.message });
    }
  }
  return (
    <Button type="button" variant="ghost" size="sm" className="shrink-0 text-muted-foreground" onClick={disconnect} title="Stop following this thread (it stays in T3 Code)">
      <Unlink aria-hidden="true" />Disconnect
    </Button>
  );
}
