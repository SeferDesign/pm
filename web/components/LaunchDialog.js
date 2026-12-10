'use client';

import { useEffect, useState } from 'react';
import { Rocket } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { launch } from '../lib/launch.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

/**
 * Start a T3 thread with the prompt edited first: the task as a prompt (with the client's and project's standing
 * instructions), ready to change, and optionally another model for this one thread.
 */
export default function LaunchDialog({ taskId, repos, hasThread, open, onOpenChange }) {
  const [task, setTask] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [newThread, setNewThread] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiFetch(`/tasks/${taskId}`).then((data) => { if (live) { setTask(data); setPrompt(data.prompt); setError(null); } }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [open, taskId]);

  function start() {
    onOpenChange(false);
    launch({ taskId, action: 't3', newThread, repos, hasThread, prompt: prompt !== task?.prompt ? prompt : undefined, provider: provider.trim() || undefined, model: model.trim() || undefined });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Start a T3 thread</DialogTitle>
        <DialogDescription>{task ? `On branch ${task.branch}. Edit the prompt first if you want to steer it.` : 'Loading…'}</DialogDescription>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <Textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={14} className="font-mono text-xs" aria-label="Prompt" />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Provider (this thread only)</span><Input value={provider} onChange={(event) => setProvider(event.target.value)} placeholder="the project's, or T3's default" /></label>
          <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Model (use with the provider)</span><Input value={model} onChange={(event) => setModel(event.target.value)} placeholder="claude-opus-5-5" /></label>
        </div>
        {task?.threads?.length ? (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={newThread} onChange={(event) => setNewThread(event.target.checked)} /> Start a new thread even though one for this task is open</label>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={start} disabled={!prompt.trim() || Boolean(provider.trim()) !== Boolean(model.trim())}><Rocket aria-hidden="true" /> Start</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
