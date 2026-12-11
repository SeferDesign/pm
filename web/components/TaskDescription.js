'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { canEditDescription } from '../lib/format.js';
import Markdown from './Markdown.js';
import MarkdownField from './MarkdownField.js';
import { Button } from './ui/button.js';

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

  async function save() {
    setSaving(true);
    try {
      const updated = await apiFetch(`/tasks/${task.id}`, { method: 'PATCH', body: { body: draft } });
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

  return (
    <section className="grid gap-2">
      <div className="section-heading">
        <h2>Details</h2>
        {editable && draft === null ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(body)}><Pencil aria-hidden="true" /> Edit</Button>
        ) : null}
      </div>
      {draft !== null ? (
        <>
          <MarkdownField value={draft} onChange={setDraft} ariaLabel="Description" placeholder="Describe the task in Markdown…" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={saving}>Cancel</Button>
            <Button type="button" onClick={save} disabled={saving || draft === body}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </>
      ) : body ? (
        <Markdown className="rounded-md border border-border bg-muted/20 p-4">{body}</Markdown>
      ) : (
        <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">No description yet.</p>
      )}
    </section>
  );
}
