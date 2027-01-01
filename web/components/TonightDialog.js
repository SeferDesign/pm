'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Folder, MoonStar, Palette, Rocket, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, RichSelect, Textarea } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { canDesign, canResearch, repoName } from '../lib/launch.js';
import { heldNote, held, overnightChanged, registerTonight } from '../lib/overnight.js';
import { zone } from '../lib/repeat.js';

/** "Run tonight": what kind of agent, in which folder, and anything more to tell it. Mounted once, in the layout. */
export default function TonightDialog() {
  const router = useRouter();
  const [taskId, setTaskId] = useState(null);
  const [task, setTask] = useState(null);
  const [action, setAction] = useState('coding');
  const [repo, setRepo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => registerTonight((id) => { setTask(null); setNote(''); setRepo(''); setTaskId(id); }), []);
  useEffect(() => {
    if (!taskId) return undefined;
    let live = true;
    apiFetch(`/tasks/${taskId}`).then((found) => {
      if (!live) return;
      setTask(found);
      setAction(found.project_repos?.length ? 'coding' : 'research');
    }).catch((error) => { if (live) { toast.error('Could not read the task', { description: error.message }); setTaskId(null); } });
    return () => { live = false; };
  }, [taskId]);

  const repos = task?.project_repos || [];
  const kinds = task ? [
    repos.length ? { value: 'coding', label: 'Code', icon: <Rocket /> } : null,
    canResearch(task) ? { value: 'research', label: 'Research', icon: <Search /> } : null,
    canDesign(task) ? { value: 'design', label: 'Design', icon: <Palette /> } : null
  ].filter(Boolean) : [];
  // An open thread is carried on where it is, so there is no folder to choose.
  const folders = action === 'coding' && repos.length > 1 && !task?.threads?.length;

  async function queue() {
    setBusy(true);
    try {
      const run = await apiFetch('/overnight', { method: 'POST', body: { task_id: taskId, action, note: note.trim() || undefined, zone: zone(), ...(folders && { repo: repo || repos[0] }) } });
      toast.success(run.status === 'queued' ? 'Queued for tonight' : 'Starting now', {
        action: run.status === 'queued' ? { label: 'Undo', onClick: () => apiFetch(`/overnight/${run.id}`, { method: 'DELETE' }).then(() => { overnightChanged(); router.refresh(); }).catch((error) => toast.error('Could not undo that', { description: error.message })) } : undefined
      });
      setTaskId(null);
      overnightChanged();
      router.refresh();
    } catch (error) {
      toast.error('Could not queue it', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(taskId)} onOpenChange={(open) => { if (!open) setTaskId(null); }}>
      <DialogContent>
        <DialogTitle>Run tonight</DialogTitle>
        <DialogDescription>{task ? task.title : 'Loading…'}</DialogDescription>
        {task && !kinds.length ? <p className="text-sm text-muted-foreground">Set a repository folder on the project first.</p> : null}
        {kinds.length ? (
          <>
            <div className="flex flex-wrap gap-2">
              <RichSelect aria-label="Agent" value={action} onValueChange={setAction} options={kinds} />
              {folders ? <RichSelect aria-label="Folder" value={repo || repos[0]} onValueChange={setRepo} options={repos.map((path) => ({ value: path, label: repoName(path), icon: <Folder /> }))} /> : null}
            </div>
            <Textarea aria-label="Note for the agent" placeholder="Note for the agent (optional)" rows={4} value={note} onChange={(event) => setNote(event.target.value)} />
            {held(task) ? <p className="text-sm text-muted-foreground">{heldNote(task)}</p> : null}
          </>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setTaskId(null)}>Cancel</Button>
          <Button type="button" onClick={queue} disabled={busy || !kinds.length}><MoonStar aria-hidden="true" /> Queue</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
