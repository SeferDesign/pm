'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/**
 * Jira has no app to register: an account is a site, the email you sign in with and an API token. pm checks them with Jira and
 * keeps them encrypted. With an `account`, it reconnects that one: the site and email are known, so only a new token is asked for.
 */
export default function JiraConnectForm({ account = null, onClose = null }) {
  const router = useRouter();
  const [values, setValues] = useState({ site: account?.name || '', email: account?.login || '', token: '' });
  const [busy, setBusy] = useState(false);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { account: saved } = await apiFetch('/accounts/jira/token', { method: 'POST', body: values });
      toast.success(`${account ? 'Reconnected' : 'Connected'} Jira ${saved.login}`, { description: 'Its projects are syncing now.' });
      setValues({ site: '', email: '', token: '' });
      router.refresh();
      onClose?.();
    } catch (error) {
      toast.error('Could not connect Jira', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2">
      {account ? null : <Input aria-label="Jira site" placeholder="acme.atlassian.net" value={values.site} onChange={set('site')} required autoComplete="off" />}
      {account ? null : <Input aria-label="Jira email" type="email" placeholder="Your Atlassian email" value={values.email} onChange={set('email')} required autoComplete="off" />}
      <Input aria-label="Jira API token" type="password" placeholder={account ? `New API token for ${account.login}` : 'API token'} value={values.token} onChange={set('token')} required autoComplete="off" />
      <p className="text-xs text-muted-foreground">Make a token at id.atlassian.com → Security → API tokens. pm reads and moves issues with it; it is kept encrypted.</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}><BrandIcon source="jira" /> {busy ? 'Checking…' : account ? 'Reconnect Jira account' : 'Connect Jira account'}</Button>
        {onClose ? <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button> : null}
      </div>
    </form>
  );
}
