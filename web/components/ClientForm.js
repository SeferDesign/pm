'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, CalendarDays, CalendarRange } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { ColorPicker, Button, Input, Textarea } from '@seferdesign/ui';
import RhythmField from './RhythmField.js';
import { ColorDot, RichSelect } from '@seferdesign/ui';
import TieField from './TieField.js';

/** Creates a client, or edits one when `client` is given. */
export default function ClientForm({ client, initial = {} }) {
  const router = useRouter();
  const [values, setValues] = useState({ name: client?.name || initial.name || '', abbreviation: client?.abbreviation || '', color: client?.color || '', clickup_workspace: client?.clickup_workspace || null, auto_pr: Boolean(client?.auto_pr), instructions: client?.instructions || '', rhythm: client?.rhythm || [], retainer_hours: client?.retainer_hours ?? '', retainer_period: client?.retainer_period || 'monthly', ...(client?.biz_client_id ? { biz_client_id: client.biz_client_id } : {}), status: client?.status || 'active' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // What agents are told needs more than editing a client does, so it is sent only when changed.
      const body = { ...values };
      if (body.instructions === (client?.instructions || '')) delete body.instructions;
      if (body.auto_pr === Boolean(client?.auto_pr)) delete body.auto_pr;
      const saved = client
        ? await apiFetch(`/clients/${client.slug}`, { method: 'PATCH', body })
        : await apiFetch('/clients', { method: 'POST', body });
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
        <span className="form-label">Abbreviation</span>
        <Input value={values.abbreviation} onChange={(event) => setValues((previous) => ({ ...previous, abbreviation: event.target.value.toUpperCase() }))}
          minLength={2} maxLength={3} pattern="[A-Za-z0-9]{2,3}" placeholder="Auto" className="w-24" />
      </label>
      <div className="form-field">
        <span className="form-label">Status</span>
        <RichSelect aria-label="Status" value={values.status} onValueChange={(status) => setValues((previous) => ({ ...previous, status }))}
          options={[
            { value: 'active', label: 'Active', icon: <ColorDot color="var(--status-active)" /> },
            { value: 'paused', label: 'Paused', icon: <ColorDot color="var(--status-paused)" /> },
            { value: 'done', label: 'Done', icon: <ColorDot color="var(--status-done)" /> }
          ]} />
        <span className="form-help">Done clients are hidden, with their projects and tasks.</span>
      </div>
      <div className="form-field form-field-wide">
        <span className="form-label" id="client-color-label">Color</span>
        <ColorPicker aria-label="Client color" value={values.color} onChange={(color) => setValues((previous) => ({ ...previous, color }))} />
        <span className="form-help">Marks the client&apos;s tasks and projects across pm.</span>
      </div>
      <TieField label="ClickUp workspace" placeholder="Search your ClickUp workspaces" endpoint="/accounts/clickup/workspaces" listKey="workspaces"
        value={values.clickup_workspace} onChange={(tie) => setValues((previous) => ({ ...previous, clickup_workspace: tie }))}
        help="Lists from this workspace are offered first." />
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
        <span className="form-help">Added to every agent prompt for this client.</span>
      </label>
      <div className="form-field form-field-wide">
        <span className="form-label">Planned on</span>
        <RhythmField value={values.rhythm} onChange={(rhythm) => setValues((previous) => ({ ...previous, rhythm }))} />
        <span className="form-help">Preferred planning days. Full, late or urgent work may use others. None: any day.</span>
      </div>
      <div className="form-field form-field-wide">
        <label className="form-label" htmlFor="client-retainer">Retainer</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input id="client-retainer" type="number" min="0" step="0.25" className="w-28" placeholder="Hours" value={values.retainer_hours} onChange={set('retainer_hours')} />
          <span className="text-sm text-muted-foreground">hours a</span>
          <RichSelect className="w-36" aria-label="Retainer period" value={values.retainer_period} onValueChange={(period) => setValues((previous) => ({ ...previous, retainer_period: period }))}
            options={[{ value: 'weekly', label: 'week', icon: <CalendarDays /> }, { value: 'monthly', label: 'month', icon: <CalendarRange /> }, { value: 'quarterly', label: 'quarter', icon: <CalendarClock /> }]} />
        </div>
        <span className="form-help">Hours per period, tracked against Biz’s uninvoiced time. Empty for none.</span>
      </div>
      <label className="form-field form-field-wide flex-row items-center gap-2">
        <input type="checkbox" checked={values.auto_pr} onChange={set('auto_pr')} />
        <span className="form-label">Open a pull request when an agent finishes a task</span>
      </label>
      <span className="form-help form-field-wide -mt-4">Off: agents don’t push or open one unless asked. Projects can override.</span>
      {error ? <p className="form-error text-sm text-danger">{error}</p> : null}
      <div className="form-actions">
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : client ? 'Save' : 'Add client'}</Button>
      </div>
    </form>
  );
}
