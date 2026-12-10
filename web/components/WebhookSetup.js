'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { timeAgo } from '../lib/format.js';
import { webhookHelp } from '../lib/webhooks.js';
import CopyButton from './CopyButton.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

const steps = Object.fromEntries(Object.entries(webhookHelp).map(([source, help]) => [source, help.steps.slice(source === 'linear' ? 2 : 1).join(' ')]));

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

  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Live updates</span>
        <Badge variant={info.live ? 'success' : info.secret_set ? 'warning' : 'outline'}>{info.live ? 'Live' : info.secret_set ? 'Waiting for the first event' : 'Not set up'}</Badge>
      </div>
      <p className="text-muted-foreground">
        {info.live
          ? `${label} told pm ${timeAgo(info.seen_at)} (${info.count} ${info.count === 1 ? 'event' : 'events'} so far), so tasks refresh as they change and the backup sync runs every ${fallbackMinutes} minutes.`
          : `Without a webhook, ${label} is read every ${intervalMinutes} minutes. A webhook makes changes show up within seconds. It is optional: the timed sync keeps working either way.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {source === 'clickup' || source === 'linear'
          ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={createAtSource}>Create in {label}</Button>
          : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => makeSecret()}>{info.secret_set ? 'New secret' : `Set up live updates`}</Button>}
      </div>

      {shown ? (
        <div className="grid gap-2 rounded-md border bg-muted/40 p-3">
          {shown.made ? null : <p>{steps[source]}</p>}
          {shown.made ? <p>{shown.made.length ? `Created for: ${shown.made.join(', ')}.` : 'Nothing was created.'}{shown.problems?.length ? ` Could not: ${shown.problems.join('; ')}.` : ''}</p> : null}
          <div className="flex flex-wrap items-center gap-2"><code className="break-all text-xs">{shown.url}</code><CopyButton text={shown.url} label="Copy URL" /></div>
          {shown.secret ? <div className="flex flex-wrap items-center gap-2"><code className="break-all text-xs">{shown.secret}</code><CopyButton text={shown.secret} label="Copy secret" /></div> : null}
          {shown.secret ? <p className="text-muted-foreground">pm shows this secret once. Make a new one if you lose it.</p> : null}
        </div>
      ) : null}
      {source === 'linear' ? (
        <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">Webhook URL</span><code className="break-all text-xs">{info.url}</code><CopyButton text={info.url} label="Copy URL" /></div>
      ) : null}
      {source === 'linear' ? (
        <p className="text-xs text-muted-foreground">Or add the webhook in Linear yourself, then paste the signing secret Linear shows:</p>
      ) : null}
      {source === 'linear' ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => { event.preventDefault(); if (pasted.trim()) makeSecret(pasted.trim()); }}>
          <Input className="max-w-xs" type="password" autoComplete="off" placeholder="Signing secret from Linear" value={pasted} onChange={(event) => setPasted(event.target.value)} aria-label="Signing secret from Linear" />
          <Button type="submit" variant="outline" size="sm" disabled={busy || !pasted.trim()}>{info.secret_set ? 'Replace secret' : 'Save secret'}</Button>
        </form>
      ) : null}
      {!shown && !info.secret_set ? <p className="text-xs text-muted-foreground">{steps[source]}</p> : null}
    </div>
  );
}
