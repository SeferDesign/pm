'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { descriptionSaved, toggleCheckbox } from '../lib/checklist.js';
import { canEditDescription } from '../lib/format.js';
import Markdown from './Markdown.js';
import MarkdownField from './MarkdownField.js';
import { Button } from '@seferdesign/ui';

const notSaved = 'Not saved. The server may be out of date.';

/**
 * A task's description: read as Markdown, and written as Markdown after Edit. The change is made at the source (GitHub,
 * ClickUp or Linear). Jira tasks, whose descriptions pm cannot write, only read.
 */
export default function TaskDescription({ task }) {
  const router = useRouter();
  const [body, setBody] = useState(task.body || '');
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const editable = canEditDescription(task);
  if (!body && !editable) return null;

  /** Saves `text` as the description. */
  async function save(text) {
    setSaving(true);
    try {
      const updated = await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: { body: text } });
      if (!descriptionSaved(text, updated.body)) throw new Error(notSaved);
      setBody(updated.body || '');
      setDraft(null);
      toast.success(updated.message || 'Saved the description');
      router.refresh();
    } catch (error) {
      toast.error('Could not save the description', { description: error.message });
    } finally {
      setSaving(false);
    }
  }

  // The box shows ticked at once; if the source refuses, the text goes back to what it was.
  async function toggle(line) {
    const before = body;
    const next = toggleCheckbox(before, line);
    if (next === before || saving) return;
    setBody(next);
    setSaving(true);
    try {
      const updated = await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: { body: next } });
      if (!descriptionSaved(next, updated.body)) throw new Error(notSaved);
      setBody(updated.body || '');
      router.refresh();
    } catch (error) {
      setBody(before);
      toast.error('Could not change the checkbox', { description: error.message });
    } finally {
      setSaving(false);
    }
  }

  // No heading: the text follows the title, as in Linear. Edit is a pencil at its end; with nothing written its place says to add one.
  return (
    <section className="grid gap-2">
      {draft !== null ? (
        // ⌘↩ saves and Esc cancels; Esc goes no further, so nothing around it closes and loses the text.
        <div className="grid gap-2" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!saving) setDraft(null); } }}>
          <MarkdownField value={draft} onChange={setDraft} ariaLabel="Description" placeholder="Describe the task…" autoFocus links={task.source === 'pm'} onSubmit={() => { if (!saving && draft !== body) save(draft); }} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={() => save(draft)} disabled={saving || draft === body}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </div>
      ) : body ? (
        <div className="flex items-start gap-2">
          <Markdown className="min-w-0 flex-1" onToggleCheckbox={editable ? toggle : null}>{body}</Markdown>
          {editable ? (
            <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label="Edit the description" title="Edit the description" onClick={() => setDraft(body)}>
              <Pencil aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : (
        <button type="button" className="w-full rounded-md py-1 text-left text-sm text-muted-foreground hover:text-foreground" onClick={() => setDraft('')}>Add a description</button>
      )}
    </section>
  );
}
