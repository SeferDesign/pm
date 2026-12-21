'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Laptop, Server, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { changedLines } from '../lib/line-diff.js';
import { cn } from '../lib/utils.js';
import { Button } from '@seferdesign/ui';

/**
 * A conflict copy: this note changed on your Mac and in pm at the same time, so pm kept its version and the Mac's text was saved beside
 * it. Shows what differs between the two (`original` is pm's version, `text` the Mac's, as it stands now) and settles it with one click:
 * keep the Mac's version (it replaces pm's) or pm's (this copy goes). Either way the copy's file leaves your Mac at the next sync.
 */
export default function NoteConflict({ note, original, text, disabled = false }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const changes = useMemo(() => (original ? changedLines(original.content, text) : []), [original, text]);

  async function settle(keep) {
    setBusy(true);
    try {
      const kept = await apiFetch(`/notes/pm/${note.id}/resolve-conflict`, { method: 'POST', body: { keep } });
      toast.success(keep === 'copy' ? 'Kept the Mac’s version' : 'Kept pm’s version', { description: 'The extra file leaves your Mac at the next sync.' });
      router.push(`/notes/${kept.id}`);
      router.refresh();
    } catch (failure) {
      toast.error(failure.message);
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 rounded-lg border border-warning bg-warning-soft px-4 py-3 text-sm" role="note">
      <p>
        <strong>This is a conflict copy.</strong>{' '}
        {original
          ? 'This note changed on your Mac and in pm at the same time. pm kept its version, and your Mac’s text is here. Pick the one to keep.'
          : 'This note changed on your Mac and in pm at the same time, and the note it was copied from is gone. Make this the note, or delete it.'}
      </p>
      {original && changes === null ? <p className="text-muted-foreground">These notes are too long to compare here. Open both and keep the one you want.</p> : null}
      {original && changes?.length ? (
        <div className="max-h-72 overflow-auto rounded-md border border-border bg-card font-mono text-xs leading-relaxed" role="group" aria-label="What differs: pm's version against the Mac's">
          {changes.map((line, index) => (line.type === 'skip' ? (
            <p key={index} className="px-3 py-0.5 text-muted-foreground">… {line.count} unchanged line{line.count === 1 ? '' : 's'}</p>
          ) : (
            <p key={index} className={cn('whitespace-pre-wrap break-words px-3 py-0.5', line.type === 'del' && 'bg-danger-soft text-danger', line.type === 'add' && 'bg-success-soft text-success')}>
              <span aria-hidden="true" className="mr-2 select-none opacity-70">{line.type === 'del' ? '−' : line.type === 'add' ? '+' : ' '}</span>
              <span className="sr-only">{line.type === 'del' ? 'pm’s version: ' : line.type === 'add' ? 'The Mac’s version: ' : ''}</span>
              {line.text || ' '}
            </p>
          )))}
        </div>
      ) : null}
      {original && changes?.length === 0 ? <p className="text-muted-foreground">The two have the same text.</p> : null}
      {original ? <p className="text-xs text-muted-foreground"><span className="text-danger">−</span> only in pm&apos;s version · <span className="text-success">+</span> only on your Mac</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={() => settle('copy')} disabled={busy || disabled}>
          {original ? <Laptop aria-hidden="true" /> : <Check aria-hidden="true" />} {original ? 'Keep the Mac’s version' : 'Make this the note'}
        </Button>
        {original ? <Button type="button" size="sm" variant="outline" onClick={() => settle('original')} disabled={busy}><Server aria-hidden="true" /> Keep pm&apos;s version</Button> : null}
        {!original ? <Button type="button" size="sm" variant="outline" onClick={async () => {
          setBusy(true);
          try { await apiFetch(`/notes/pm/${note.id}?base_version=${note.version}`, { method: 'DELETE' }); router.push('/notes'); router.refresh(); } catch (failure) { toast.error(failure.message); setBusy(false); }
        }} disabled={busy}><Trash2 aria-hidden="true" /> Delete this copy</Button> : null}
      </div>
    </div>
  );
}
