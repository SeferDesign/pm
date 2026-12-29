'use client';

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle, RichSelect, Textarea } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { useRouter } from 'next/navigation';
import { markUpdateSent } from '../lib/update-sent.js';
import CopyButton from './CopyButton.js';

/** A client's week as an update you can paste: done, in progress, waiting, coming up, and the retainer's hours. Trim it before copying. */
export default function SummaryPanel({ client }) {
  const router = useRouter();
  const [days, setDays] = useState(7);
  const [summary, setSummary] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    apiFetch(`/clients/${client}/summary?days=${days}`).then((data) => { if (!live) return; setSummary(data); setText(data.markdown); setError(null); }).catch((failure) => live && setError(failure.message));
    return () => { live = false; };
  }, [client, days]);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <RichSelect aria-label="Look back" className="w-32" value={String(days)} onValueChange={(value) => setDays(Number(value))}
          options={[['7', '7 days'], ['14', '14 days'], ['30', '30 days']].map(([value, label]) => ({ value, label }))} />
        {summary ? <CopyButton text={text} label={days === 7 ? 'Copy weekly summary' : 'Copy summary'} onCopied={() => markUpdateSent(client).then(() => router.refresh())} /> : null}
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {summary ? <Textarea aria-label="Summary" rows={16} className="max-h-[55vh] font-mono text-xs" value={text} onChange={(event) => setText(event.target.value)} /> : <p className="text-sm text-muted-foreground">Loading…</p>}
    </div>
  );
}

/** The same in a dialog, for a menu's "Copy weekly summary…". */
export function SummaryDialog({ client, name, onClose }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogTitle>{name}: weekly summary</DialogTitle>
        <DialogDescription className="sr-only">Trim it, then copy</DialogDescription>
        <SummaryPanel client={client} />
      </DialogContent>
    </Dialog>
  );
}
