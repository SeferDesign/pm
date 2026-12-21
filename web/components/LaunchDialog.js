'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Rocket } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { launch } from '../lib/launch.js';
import { agentAppLabels, agentAppOptions } from './agentApps.js';
import { RichSelect } from '@seferdesign/ui';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

/**
 * Start an agent with the prompt edited first: the task as a prompt (with the client's and project's standing
 * instructions), ready to change, and optionally another app, or another model for this one agent (T3 only).
 */
export default function LaunchDialog({ taskId, repos, hasThread, open, onOpenChange }) {
  const router = useRouter();
  const [task, setTask] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [newThread, setNewThread] = useState(false);
  // Empty follows the project's app, else the one chosen in Settings.
  const [app, setApp] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    apiFetch(`/tasks/${taskId}`).then((data) => { if (live) { setTask(data); setPrompt(data.prompt); setError(null); } }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [open, taskId]);

  const chosenApp = app || task?.agent_app || 't3';
  const usesT3 = chosenApp === 't3';

  function start() {
    onOpenChange(false);
    launch({ taskId, app: app || undefined, newThread, repos, hasThread: hasThread && (!app || app === 't3'), prompt: prompt !== task?.prompt ? prompt : undefined, provider: usesT3 ? provider.trim() || undefined : undefined, model: usesT3 ? model.trim() || undefined : undefined, onStarted: () => router.refresh() });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>Start an agent</DialogTitle>
        <DialogDescription>{task ? `On branch ${task.branch}. Edit the prompt first if you want to steer it.` : 'Loading…'}</DialogDescription>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <Textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={14} className="font-mono text-xs" aria-label="Prompt" />
        <div className="grid gap-1 text-sm">
          <span className="text-muted-foreground">App</span>
          <RichSelect aria-label="App" value={app} onValueChange={setApp}
            options={agentAppOptions({ value: '', label: `Default (${agentAppLabels[task?.agent_app] || 'T3 Code'})` })} />
        </div>
        {usesT3 ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Provider (this agent only)</span><Input value={provider} onChange={(event) => setProvider(event.target.value)} placeholder="the project's, or T3's default" /></label>
          <label className="grid gap-1 text-sm"><span className="text-muted-foreground">Model (use with the provider)</span><Input value={model} onChange={(event) => setModel(event.target.value)} placeholder="claude-opus-5-5" /></label>
        </div>
        ) : null}
        {usesT3 && task?.threads?.length ? (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={newThread} onChange={(event) => setNewThread(event.target.checked)} /> Start a new agent even though one for this task is open</label>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" onClick={start} disabled={!prompt.trim() || (usesT3 && Boolean(provider.trim()) !== Boolean(model.trim()))}><Rocket aria-hidden="true" /> Start</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
