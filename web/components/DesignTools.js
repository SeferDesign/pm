'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, Frame, Palette, PenTool, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { RichSelect } from '@seferdesign/ui';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

/** What each kind of design tool is called and shown as (there is no logo for them as there is for sources). */
export const designKindLabels = { doop: 'Doop', figma: 'Figma', other: 'Another tool' };
export const designKindIcons = { doop: <Frame aria-hidden="true" />, figma: <PenTool aria-hidden="true" />, other: <Palette aria-hidden="true" /> };
const kindOptions = Object.entries(designKindLabels).map(([value, label]) => ({ value, label, icon: designKindIcons[value] }));

const blank = { kind: 'doop', name: '', server: '', url: '', notes: '' };

/** One design tool's form, in a dialog: what kind it is, what to call it, its MCP server's name in Claude Code, and where it lives. */
function ToolDialog({ tool, servers, onSave, onOpenChange }) {
  const [draft, setDraft] = useState({ ...blank, ...tool });
  const [saving, setSaving] = useState(false);
  const set = (field) => (event) => setDraft((current) => ({ ...current, [field]: event.target.value }));
  const defaultServer = servers[draft.kind] || '';
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    const worked = await onSave({ ...draft, name: draft.name.trim() || (draft.kind === 'other' ? '' : designKindLabels[draft.kind]), server: draft.server.trim() || defaultServer });
    setSaving(false);
    if (worked) onOpenChange(false);
  }
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>{tool.id ? 'Edit design tool' : 'Add a design tool'}</DialogTitle>
        <DialogDescription>The Design agent works in the tools you connect here, through their MCP servers in Claude Code. pm keeps no logins.</DialogDescription>
        <form onSubmit={save} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            <span className="form-label">Tool</span>
            <RichSelect aria-label="Tool" value={draft.kind} onValueChange={(kind) => setDraft((current) => ({ ...current, kind }))} options={kindOptions} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="form-label">Name</span>
            <Input value={draft.name} onChange={set('name')} placeholder={draft.kind === 'other' ? 'Penpot' : designKindLabels[draft.kind]} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="form-label">MCP server in Claude Code</span>
            <Input value={draft.server} onChange={set('server')} placeholder={defaultServer || 'penpot'} />
            <span className="form-help">The name <code>claude mcp list</code> shows for it{defaultServer ? `; ${designKindLabels[draft.kind]} is usually ` : ''}{defaultServer ? <code>{defaultServer}</code> : null}.</span>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="form-label">Address (optional)</span>
            <Input value={draft.url} onChange={set('url')} placeholder={draft.kind === 'doop' ? 'http://localhost:3100' : 'https://…'} />
            <span className="form-help">Where your instance is (a local Doop&apos;s address, say). The agent is told it.</span>
          </label>
          <label className="grid gap-1 text-sm">
            <span className="form-label">Notes for the agent (optional)</span>
            <Textarea rows={3} value={draft.notes} onChange={set('notes')} placeholder="Our marketing canvas is “Site”; use the Brand file in Figma for colors." />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}><Check aria-hidden="true" /> {saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The design tools the Design agent works in (`design_tools` in Settings, shared with the Apple apps): Doop, Figma or any other design app with
 * an MCP server. The list is saved whole each time it changes.
 */
export default function DesignTools({ tools: initial, servers }) {
  const router = useRouter();
  const [tools, setTools] = useState(initial || []);
  const [editing, setEditing] = useState(null);

  async function persist(next, message) {
    try {
      const result = await apiFetch('/settings', { method: 'PATCH', body: { design_tools: next } });
      setTools(result.design_tools);
      toast.success('Saved', { description: message });
      router.refresh();
      return true;
    } catch (error) {
      toast.error('Could not save', { description: error.message });
      return false;
    }
  }
  const save = (tool) => persist(tool.id ? tools.map((item) => (item.id === tool.id ? tool : item)) : [...tools, tool], `${tool.name || designKindLabels[tool.kind]} is connected`);
  const remove = (tool) => persist(tools.filter((item) => item.id !== tool.id), `${tool.name} is disconnected`);

  return (
    <div className="grid gap-2">
      <span className="text-muted-foreground">Design tools</span>
      {tools.length ? (
        <ul className="grid gap-1">
          {tools.map((tool) => (
            <li key={tool.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
              <span className="text-muted-foreground [&_svg]:size-4">{designKindIcons[tool.kind]}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{tool.name}</div>
                <div className="truncate text-xs text-muted-foreground">{tool.server}{tool.url ? ` · ${tool.url}` : ''}</div>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label={`Edit ${tool.name}`} title="Edit" onClick={() => setEditing(tool)}><Pencil aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon" aria-label={`Disconnect ${tool.name}`} title="Disconnect" onClick={() => remove(tool)}><Trash2 aria-hidden="true" /></Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-muted-foreground">None connected yet: add Doop, Figma or another design app to offer Design on tasks.</p>}
      <div><Button type="button" size="sm" variant="outline" onClick={() => setEditing({})}><Plus aria-hidden="true" /> Connect a design tool</Button></div>
      {editing ? <ToolDialog tool={editing} servers={servers || {}} onSave={save} onOpenChange={(open) => { if (!open) setEditing(null); }} /> : null}
    </div>
  );
}
