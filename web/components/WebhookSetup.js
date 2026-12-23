'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo } from '../lib/format.js';
import { isLocalUrl, webhookHelp } from '../lib/webhooks.js';
import { Panel } from './ConnectionRows.js';
import CopyButton from './CopyButton.js';
import { Badge, Button, Input } from '@seferdesign/ui';

/**
 * Live updates for one source: whether its webhook is working, and how to set it up. Tasks refresh when the source says
 * something changed; the timed sync stays on as the backup, and slows down once a webhook is working.
 */
export default function WebhookSetup({ source, label, info, intervalMinutes, fallbackMinutes }) {
  const router = useRouter();
  const [shown, setShown] = useState(null);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action, done) {
    setBusy(true);
    try {
      await action();
      done?.();
      router.refresh();
    } catch (error) {
      toast.error('Could not set up live updates', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  const makeSecret = (secret) => run(async () => setShown(await apiFetch(`/webhooks/${source}/secret`, { method: 'POST', body: secret ? { secret } : {} })), () => setPasted(''));
  const createAtSource = () => run(async () => {
    const result = await apiFetch(`/webhooks/${source}/create`, { method: 'POST', body: {} });
    setShown({ url: info.url, made: result.made, problems: result.problems });
  });

  const help = webhookHelp[source];
  return (
    <Panel title="Live updates" action={<Badge variant={info.live ? 'success' : info.secret_set ? 'warning' : 'outline'}>{info.live ? 'Live' : info.secret_set ? 'Waiting for the first event' : 'Not set up'}</Badge>}>
      <p className="text-muted-foreground">
        {info.live
          ? `Last event ${timeAgo(info.seen_at)} (${info.count} so far). The backup sync runs every ${fallbackMinutes} minutes.`
          : `Optional. Without a webhook, ${label} is read every ${intervalMinutes} minutes; with one, changes show in seconds.`}
      </p>
      {isLocalUrl(info.url) ? <p className="text-warning">{label} can’t reach this address. Set up webhooks on the cloud pm.</p> : null}
      <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">Webhook URL</span><code className="break-all text-xs">{info.url}</code><CopyButton text={info.url} label="Copy URL" /></div>
      <div>
        {source === 'clickup' || source === 'linear'
          ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={createAtSource}>Create in {label}</Button>
          : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => makeSecret()}>{info.secret_set ? 'New secret' : 'Set up live updates'}</Button>}
      </div>
      {shown ? (
        <div className="grid gap-2 rounded-md border bg-muted/40 p-3">
          {shown.made ? <p>{shown.made.length ? `Created for: ${shown.made.join(', ')}.` : 'Nothing was created.'}{shown.problems?.length ? ` Could not: ${shown.problems.join('; ')}.` : ''}</p> : null}
          {shown.secret ? <div className="flex flex-wrap items-center gap-2"><code className="break-all text-xs">{shown.secret}</code><CopyButton text={shown.secret} label="Copy secret" /></div> : null}
          {shown.secret ? <p className="text-muted-foreground">Shown once.</p> : null}
        </div>
      ) : null}
      {source === 'linear' ? (
        <form className="record-form" onSubmit={(event) => { event.preventDefault(); if (pasted.trim()) makeSecret(pasted.trim()); }}>
          <label className="form-field">
            <span className="form-label">Signing secret from Linear</span>
            <Input type="password" autoComplete="off" value={pasted} onChange={(event) => setPasted(event.target.value)} />
          </label>
          <div className="form-actions"><Button type="submit" variant="outline" size="sm" disabled={busy || !pasted.trim()}>{info.secret_set ? 'Replace secret' : 'Save secret'}</Button></div>
        </form>
      ) : null}
      <details className="rounded-md border border-border px-3 py-2">
        <summary className="cursor-pointer select-none font-medium">How to set it up</summary>
        <div className="mt-2 grid gap-2">
          <p className="text-muted-foreground">Who can do it: {help.who}</p>
          <ol className="grid list-decimal gap-1.5 pl-5">{help.steps.map((step) => <li key={step}>{step}</li>)}</ol>
          <p className="text-muted-foreground">{help.note}</p>
        </div>
      </details>
    </Panel>
  );
}
