'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from '@seferdesign/ui';

/**
 * Starts a blank note (tied to the task, project or client given, else standalone) and opens it with the cursor in its heading, which
 * names it. Returns a function that does it, and whether it is under way.
 */
export function useStartNote({ client = null, project = null, task = null } = {}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function start() {
    setBusy(true);
    try {
      const note = await apiFetch('/notes/pm', { method: 'POST', body: { content: '# ', ...(task ? { task } : project ? { project } : client ? { client } : {}) } });
      router.push(`/notes/${note.id}`);
    } catch (failure) {
      toast.error('Could not start a note', { description: failure.message });
    } finally {
      setBusy(false);
    }
  }
  return [start, busy];
}

/** The New note button. `iconOnly` is a small quiet plus, for a section that already has notes. */
export default function NewNoteButton({ client = null, project = null, task = null, size = 'sm', variant = 'outline', iconOnly = false }) {
  const [start, busy] = useStartNote({ client, project, task });
  return iconOnly
    ? <Button type="button" size="icon" variant="ghost" className="size-8 text-muted-foreground" onClick={start} disabled={busy} title="New note" aria-label="New note"><Plus aria-hidden="true" /></Button>
    : <Button type="button" size={size} variant={variant} onClick={start} disabled={busy}><Plus aria-hidden="true" /> New note</Button>;
}
