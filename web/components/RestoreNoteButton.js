'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from '@seferdesign/ui';

/** Brings a deleted note back where it was; its file returns to your Mac at the next sync. */
export default function RestoreNoteButton({ id, title }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function restore() {
    setBusy(true);
    try {
      await apiFetch(`/notes/pm/${id}/restore`, { method: 'POST' });
      toast.success(`Restored “${title}”`, { action: { label: 'Open', onClick: () => router.push(`/notes/${id}`) } });
      router.refresh();
    } catch (failure) {
      toast.error(failure.message);
      setBusy(false);
    }
  }
  return <Button type="button" size="sm" variant="outline" onClick={restore} disabled={busy}><Undo2 aria-hidden="true" /> {busy ? 'Restoring…' : 'Restore'}</Button>;
}
