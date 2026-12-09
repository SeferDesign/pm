'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FolderKanban, ListTodo, Sparkles, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import RichSelect from './RichSelect.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/** Makes the first plan for a day or week. A rule-based plan appears at once; the AI's follows when it is ready. */
export default function PlanStart({ kind, date, claudeEnabled, defaultBy = 'project' }) {
  const router = useRouter();
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(null);
  const [by, setBy] = useState(defaultBy);

  async function start(claude) {
    setBusy(claude ? 'claude' : 'rules');
    try {
      await apiFetch('/plans', { method: 'POST', body: { kind, date, by, instruction: instruction.trim() || undefined, claude } });
      router.refresh();
    } catch (error) {
      toast.error('Could not make a plan', { description: error.message });
      setBusy(null);
    }
  }

  return (
    <div className="grid max-w-xl gap-3 rounded-lg border border-border bg-card p-4">
      <p className="text-sm text-muted-foreground">pm looks at your calendars and your late, in-progress and upcoming tasks, then proposes where each fits. You approve it, or edit first. Nothing reaches your calendar until you book it.</p>
      <label className="grid gap-1 text-sm">
        <span className="form-label">Anything to keep in mind? <span className="font-normal text-muted-foreground">(optional)</span></span>
        <Input value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Leave Friday afternoon open" />
      </label>
      <div className="grid gap-1 text-sm">
        <span className="form-label">Plan by</span>
        <RichSelect aria-label="Plan by" value={by} onValueChange={setBy}
          options={[{ value: 'project', label: 'Project', icon: <FolderKanban /> }, { value: 'task', label: 'Task', icon: <ListTodo /> }]} />
      </div>
      <div className="flex flex-wrap gap-2">
        {claudeEnabled ? <Button disabled={Boolean(busy)} onClick={() => start(true)}><Sparkles aria-hidden="true" /> {busy === 'claude' ? 'Planning…' : `Plan my ${kind} with AI`}</Button> : null}
        <Button variant={claudeEnabled ? 'outline' : 'default'} disabled={Boolean(busy)} onClick={() => start(false)}><Wand2 aria-hidden="true" /> {busy === 'rules' ? 'Planning…' : claudeEnabled ? 'Plan without AI' : `Plan my ${kind}`}</Button>
      </div>
    </div>
  );
}
