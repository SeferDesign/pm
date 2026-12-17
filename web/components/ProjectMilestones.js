'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { formatDate, sourceLabels } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/**
 * A project's milestones, in its settings: pm's own (a name and a day, added, edited and removed here, each saved as it is changed) and,
 * read only beneath them, the ones its sources report (a GitHub milestone with a due date, the end of a Linear cycle).
 */
export default function ProjectMilestones({ project }) {
  const router = useRouter();
  const own = (project.milestones || []).filter((mark) => mark.source === 'pm');
  const fromSources = (project.milestones || []).filter((mark) => mark.source !== 'pm');
  const [draft, setDraft] = useState({ name: '', date: '' });
  const [busy, setBusy] = useState(false);

  async function run(action, { done } = {}) {
    setBusy(true);
    try {
      await action();
      if (done) toast.success(done);
      router.refresh();
    } catch (failure) {
      toast.error('Could not save the milestone', { description: failure.message });
    } finally {
      setBusy(false);
    }
  }
  const add = (event) => {
    event.preventDefault();
    if (!draft.name.trim() || !draft.date) return;
    run(async () => {
      await apiFetch(`/projects/${project.id}/milestones`, { method: 'POST', body: { name: draft.name, date: draft.date } });
      setDraft({ name: '', date: '' });
    });
  };

  return (
    <div className="form-field form-field-wide">
      <span className="form-label">Milestones</span>
      {own.length ? (
        <ul className="grid gap-2">
          {own.map((mark) => (
            <li key={`${mark.id}-${mark.name}-${mark.date}`} className="flex flex-wrap items-center gap-2">
              <Input aria-label={`Name of ${mark.name}`} defaultValue={mark.name} className="min-w-40 flex-1" disabled={busy}
                onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== mark.name) run(() => apiFetch(`/projects/${project.id}/milestones/${mark.id}`, { method: 'PATCH', body: { name } })); else event.target.value = mark.name; }} />
              <Input type="date" aria-label={`Day of ${mark.name}`} defaultValue={mark.date} className="w-40" disabled={busy}
                onChange={(event) => { if (event.target.value && event.target.value !== mark.date) run(() => apiFetch(`/projects/${project.id}/milestones/${mark.id}`, { method: 'PATCH', body: { date: event.target.value } })); }} />
              <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${mark.name}`} disabled={busy}
                onClick={() => run(() => apiFetch(`/projects/${project.id}/milestones/${mark.id}`, { method: 'DELETE' }), { done: 'Removed' })}>
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No milestones of your own yet.</p>}
      <form onSubmit={add} className="flex flex-wrap items-center gap-2">
        <Input aria-label="New milestone name" placeholder="Client review" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} className="min-w-40 flex-1" />
        <Input type="date" aria-label="New milestone day" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} className="w-40" />
        <Button type="submit" variant="outline" disabled={busy || !draft.name.trim() || !draft.date}><Plus aria-hidden="true" /> Add milestone</Button>
      </form>
      {fromSources.length ? (
        <div className="grid gap-1 pt-2">
          <span className="text-xs font-medium text-muted-foreground">From your sources (change them there)</span>
          <ul className="grid gap-1 text-sm">
            {fromSources.map((mark) => (
              <li key={`${mark.source}-${mark.date}-${mark.name}`} className="flex flex-wrap items-center gap-2 text-muted-foreground">
                <BrandIcon source={mark.source} className="size-4" />
                <span className="text-foreground">{mark.name}</span>
                <span>{formatDate(mark.date)}</span>
                <span className="inline-flex items-center gap-1 text-xs"><Lock className="size-3" aria-hidden="true" />{sourceLabels[mark.source] || mark.source}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <span className="form-help">Milestones are kept in pm only; nothing is written to GitHub or Linear. They show on the project&apos;s timeline.</span>
    </div>
  );
}
