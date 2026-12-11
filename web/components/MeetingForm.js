'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

const wholeClient = 'client';

/**
 * The Meeting workflow: a client and (optionally) one of its projects, then a note for the meeting, tied to them and
 * opened. `projects` are the active ones; a project that is done is not offered.
 */
export default function MeetingForm({ clients, projects }) {
  const router = useRouter();
  const [clientSlug, setClientSlug] = useState('');
  const [projectId, setProjectId] = useState(wholeClient);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  const color = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const options = useMemo(() => projects.filter((item) => item.client_slug === clientSlug && item.status !== 'done'), [projects, clientSlug]);

  async function start(event) {
    event.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      const note = await apiFetch('/workflows/meeting', { method: 'POST', body: {
        client: clientSlug, date, ...(projectId !== wholeClient && { project: Number(projectId) }), ...(title.trim() && { title: title.trim() })
      } });
      router.push(`/notes/${note.id}`);
    } catch (failure) {
      setProblem(failure.message);
      setBusy(false);
    }
  }

  return (
    <form className="grid max-w-2xl gap-4" onSubmit={start}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1 text-sm">
          <span className="form-label">Client</span>
          <RichSelect aria-label="Client" value={clientSlug} onValueChange={(slug) => { setClientSlug(slug); setProjectId(wholeClient); }} placeholder="Choose a client…"
            options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
        </div>
        <div className="grid gap-1 text-sm">
          <span className="form-label">Project <span className="font-normal text-muted-foreground">(optional)</span></span>
          <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} disabled={!clientSlug}
            options={[{ value: wholeClient, label: 'The client in general', icon: <ColorDot color={color[clientSlug]} /> },
              ...options.map((item) => ({ value: String(item.id), label: item.name, icon: <ColorDot color={color[clientSlug]} /> }))]} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="form-label">Date</span>
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="form-label">Title <span className="font-normal text-muted-foreground">(optional)</span></span>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder={`Meeting ${date}`} />
        </label>
      </div>
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
      <div><Button type="submit" disabled={busy || !clientSlug || !date}>{busy ? 'Starting…' : 'Start meeting note'}</Button></div>
    </form>
  );
}
