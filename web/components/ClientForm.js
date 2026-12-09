'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import Combobox from './Combobox.js';
import NotesPathField from './NotesPathField.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';
import { X } from 'lucide-react';

/** Creates a client, or edits one when `client` is given. */
export default function ClientForm({ client, notesRoot = null, initial = {} }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: client?.name || initial.name || '', color: client?.color || '', notes_folder: client?.notes_folder || initial.notes_folder || '', linear_initiative: client?.linear_initiative || null, auto_pr: Boolean(client?.auto_pr), instructions: client?.instructions || '', ...(client?.biz_client_id ? { biz_client_id: client.biz_client_id } : {}), archived: Boolean(client?.archived) });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [initiativeDraft, setInitiativeDraft] = useState('');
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
      <label className="form-field">
        <span className="form-label">Color</span>
        <Input value={values.color} onChange={set('color')} placeholder="#3a7bd5" />
      </label>
      <div className="form-field form-field-wide">
        <label className="form-label" htmlFor="client-notes">Notes document or folder</label>
        <NotesPathField id="client-notes" value={values.notes_folder} onChange={(path) => setValues((previous) => ({ ...previous, notes_folder: path }))}
          notesRoot={notesRoot} who={values.name || 'this client'} placeholder="A document (Globex.md) or a folder" />
        <span className="form-help">Relative to your notes folder. A document or a folder of documents, shown on the client&apos;s Notes tab. pm only reads them; it never makes tasks from them. Projects without notes of their own show this.</span>
      </div>
      <div className="form-field form-field-wide">
        <span className="form-label">Linear initiative</span>
        {values.linear_initiative ? (
          <p className="flex items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 py-0.5 pl-2 pr-1">
              {values.linear_initiative.name || values.linear_initiative.id}
              <button type="button" className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Untie the Linear initiative"
                onClick={() => setValues((previous) => ({ ...previous, linear_initiative: null }))}><X className="size-3.5" aria-hidden="true" /></button>
            </span>
          </p>
        ) : null}
        <Combobox
          value={initiativeDraft}
          onValueChange={setInitiativeDraft}
          placeholder="Search your Linear initiatives"
          load={async (refresh) => {
            const { initiatives, problems } = await apiFetch(`/accounts/linear/initiatives${refresh ? '?refresh=true' : ''}`);
            return { items: initiatives, problems };
          }}
          matches={(item, query) => item.id !== values.linear_initiative?.id && (!query || item.name.toLowerCase().includes(query))}
          itemKey={(item) => item.id}
          renderItem={(item) => (
            <div className="min-w-0">
              <div className="truncate">{item.name}</div>
              <div className="truncate text-xs text-muted-foreground">{[item.status, `${item.project_ids.length} ${item.project_ids.length === 1 ? 'project' : 'projects'}`].filter(Boolean).join(' · ')}</div>
            </div>
          )}
          onSelect={(item) => { setValues((previous) => ({ ...previous, linear_initiative: { id: item.id, name: item.name, url: item.url } })); setInitiativeDraft(''); }}
        />
        <span className="form-help">Ties this client to a Linear initiative. Its projects are then offered first when you pick Linear projects for one of this client&apos;s projects. pm only reads initiatives.</span>
      </div>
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
