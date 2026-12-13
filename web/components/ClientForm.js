'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarDays, CalendarRange } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import ColorPicker from './ColorPicker.js';
import NotesPathField from './NotesPathField.js';
import RhythmField from './RhythmField.js';
import RichSelect from './RichSelect.js';
import TieField from './TieField.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

/** Creates a client, or edits one when `client` is given. */
export default function ClientForm({ client, notesRoot = null, initial = {} }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: client?.name || initial.name || '', color: client?.own_color || '', notes_folder: client?.notes_folder || initial.notes_folder || '', linear_initiative: client?.linear_initiative || initial.linear_initiative || null, clickup_workspace: client?.clickup_workspace || null, auto_pr: Boolean(client?.auto_pr), instructions: client?.instructions || '', rhythm: client?.rhythm || [], retainer_hours: client?.retainer_hours ?? '', retainer_period: client?.retainer_period || 'monthly', ...(client?.biz_client_id ? { biz_client_id: client.biz_client_id } : {}), archived: Boolean(client?.archived) });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const linearColor = values.linear_initiative?.color || null;
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = client
        ? await apiFetch(`/clients/${client.slug}`, { method: 'PATCH', body: values })
        : await apiFetch('/clients', { method: 'POST', body: values });
      toast.success(client ? 'Saved' : `Added ${saved.name}`);
      router.push(`/clients/${saved.slug}`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="record-form">
      <label className="form-field">
        <span className="form-label">Name</span>
        <Input value={values.name} onChange={set('name')} required />
      </label>
      <div className="form-field form-field-wide">
        <span className="form-label" id="client-color-label">Color</span>
        <ColorPicker aria-label="Client color" value={values.color} fallback={linearColor} onChange={(color) => setValues((previous) => ({ ...previous, color }))} />
        <span className="form-help">
          Marks the client&apos;s tasks and projects across pm.
          {linearColor ? ` ${values.color ? "Yours, instead of the color of its Linear initiative. Choose No color to follow Linear again." : "No color: it follows the color of its Linear initiative. Pick one to use your own."}` : ''}
        </span>
      </div>
      <div className="form-field form-field-wide">
        <label className="form-label" htmlFor="client-notes">Notes document or folder</label>
        <NotesPathField id="client-notes" value={values.notes_folder} onChange={(path) => setValues((previous) => ({ ...previous, notes_folder: path }))}
          notesRoot={notesRoot} who={values.name || 'this client'} placeholder="A document (Globex.md) or a folder" />
        <span className="form-help">Relative to your notes folder. A document or a folder of documents, shown on the client&apos;s Notes tab. pm only reads them; it never makes tasks from them. Projects without notes of their own show this.</span>
      </div>
      <TieField label="Linear initiative" placeholder="Search your Linear initiatives" endpoint="/accounts/linear/initiatives" listKey="initiatives"
        value={values.linear_initiative} onChange={(tie) => setValues((previous) => ({ ...previous, linear_initiative: tie }))}
        describe={(item) => [item.status, `${item.project_ids.length} ${item.project_ids.length === 1 ? 'project' : 'projects'}`].filter(Boolean).join(' · ')}
        help="Ties this client to a Linear initiative. Its projects are then offered first when you pick Linear projects for one of this client's projects. pm only reads initiatives." />
      <TieField label="ClickUp workspace" placeholder="Search your ClickUp workspaces" endpoint="/accounts/clickup/workspaces" listKey="workspaces"
        value={values.clickup_workspace} onChange={(tie) => setValues((previous) => ({ ...previous, clickup_workspace: tie }))}
        help="Ties this client to a ClickUp workspace. Its spaces, folders and lists are then offered first when you pick ClickUp lists for one of this client's projects." />
      {client?.biz_client_id ? (
        <p className="form-field-wide flex items-center gap-2 text-sm text-muted-foreground">
          Tied to Biz client #{client.biz_client_id}.
          <button type="button" className="underline-offset-4 hover:underline" onClick={() => setValues((previous) => ({ ...previous, biz_client_id: '' }))}>
            {values.biz_client_id === '' ? 'Untied once you save' : 'Untie'}
          </button>
        </p>
      ) : null}
      <label className="form-field form-field-wide">
        <span className="form-label">Standing instructions for agents</span>
        <Textarea value={values.instructions} onChange={set('instructions')} rows={3} placeholder="Our branches go through review. Never touch the staging database." />
        <span className="form-help">Added to every prompt for this client&apos;s projects and tasks.</span>
      </label>
      <div className="form-field form-field-wide">
        <span className="form-label">Planned on</span>
        <RhythmField value={values.rhythm} onChange={(rhythm) => setValues((previous) => ({ ...previous, rhythm }))} />
        <span className="form-help">The weekdays (and, if you like, only the mornings or afternoons) this client&apos;s work is planned on, such as Tuesdays and Thursdays. The day and week planners suggest those days and group its tasks there, but use other days when those are full, and for anything late, due before the next such day, or planned by you for another day. None chosen: any day.</span>
      </div>
      <div className="form-field form-field-wide">
        <label className="form-label" htmlFor="client-retainer">Retainer</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="client-retainer" type="number" min="0" step="0.25" className="w-28" placeholder="Hours" value={values.retainer_hours} onChange={set('retainer_hours')} />
          <span className="text-sm text-muted-foreground">hours a</span>
          <RichSelect className="w-36" aria-label="Retainer period" value={values.retainer_period} onValueChange={(period) => setValues((previous) => ({ ...previous, retainer_period: period }))}
            options={[{ value: 'weekly', label: 'week', icon: <CalendarDays /> }, { value: 'monthly', label: 'month', icon: <CalendarRange /> }, { value: 'quarterly', label: 'quarter', icon: <CalendarClock /> }]} />
        </div>
        <span className="form-help">The hours this client pays for each period. With the client tied to Biz, its page shows the time logged in Biz and not yet on an invoice against them: hours used, the share of the retainer, and whether that is ahead of, on or behind how far through the period it is. Leave empty for none.</span>
      </div>
      <label className="form-field form-field-wide flex-row items-center gap-2">
        <input type="checkbox" checked={values.auto_pr} onChange={set('auto_pr')} />
        <span className="form-label">Open a pull request when an agent finishes a task</span>
      </label>
      <span className="form-help form-field-wide -mt-4">Off: agents are told not to push or open a pull request unless you ask. Each project can follow this or set its own.</span>
      {client ? (
        <label className="form-field form-field-wide flex-row items-center gap-2">
          <input type="checkbox" checked={values.archived} onChange={set('archived')} />
          <span className="form-label">Archived (hidden everywhere)</span>
        </label>
      ) : null}
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : client ? 'Save' : 'Add client'}</Button>
      </div>
    </form>
  );
}
