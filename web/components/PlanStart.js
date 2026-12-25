'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, ChevronDown, FolderKanban, History, ListTodo, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, RichSelect, Button, Input } from '@seferdesign/ui';

/** Makes the first plan for a day or week. A rule-based plan appears at once; the AI's follows when it is ready. */
export default function PlanStart({ kind, date, claudeEnabled, defaultBy = 'project', past = false, recent = [] }) {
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
    <div className="grid max-w-xl gap-3">
      {past ? <p className="text-sm text-danger" role="status">Plans cannot be made for {kind === 'week' ? 'a week' : 'a day'} before today.</p> : null}
      <div className="flex items-end gap-1">
        <label className="grid flex-1 gap-1 text-sm">
          <span className="form-label">Notes for the plan</span>
          <Input value={instruction} onChange={(event) => setInstruction(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !past && !busy) { event.preventDefault(); start(claudeEnabled); } }} />
        </label>
        {recent.length ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" aria-label="Recent notes" title="Recent notes"><History aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-sm">
              {recent.map((note) => <DropdownMenuItem key={note} onSelect={() => setInstruction(note)}><History aria-hidden="true" /> <span className="truncate">{note}</span></DropdownMenuItem>)}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      <div className="grid gap-1 text-sm">
        <span className="form-label">Plan by</span>
        <RichSelect aria-label="Plan by" value={by} onValueChange={setBy}
          options={[{ value: 'project', label: 'Project', icon: <FolderKanban /> }, { value: 'task', label: 'Task', icon: <ListTodo /> }]} />
      </div>
      <div className="flex gap-px">
        <Button className={claudeEnabled ? 'rounded-r-none' : undefined} disabled={past || Boolean(busy)} title="Nothing is booked until you approve" onClick={() => start(claudeEnabled)}>
          <CalendarClock aria-hidden="true" /> {busy ? 'Planning…' : `Plan my ${kind}`}
        </Button>
        {claudeEnabled ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button className="rounded-l-none px-2" aria-label="More ways to plan" disabled={past || Boolean(busy)}><ChevronDown aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem onSelect={() => start(false)}><Wand2 aria-hidden="true" /> Plan without AI</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}
