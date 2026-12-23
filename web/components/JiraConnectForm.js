'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { Button, Input } from '@seferdesign/ui';

/**
 * Jira has no app to register: an account is a site, the email you sign in with and an API token. pm checks them with Jira and
 * keeps them encrypted. With an `account`, it reconnects that one: the site and email are known, so only a new token is asked for.
 */
export default function JiraConnectForm({ account = null, onClose = null, done = null }) {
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
      if (done) router.push(done);
      router.refresh();
      onClose?.();
    } catch (error) {
      toast.error('Could not connect Jira', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="record-form">
      {account ? null : (
        <>
          <label className="form-field">
            <span className="form-label">Site</span>
            <Input placeholder="acme.atlassian.net" value={values.site} onChange={set('site')} required autoComplete="off" />
          </label>
          <label className="form-field">
            <span className="form-label">Email</span>
            <Input type="email" placeholder="Your Atlassian email" value={values.email} onChange={set('email')} required autoComplete="off" />
          </label>
        </>
      )}
      <label className="form-field form-field-wide">
        <span className="form-label">{account ? 'New API token' : 'API token'}</span>
        <Input type="password" value={values.token} onChange={set('token')} required autoComplete="off" />
        <span className="form-help">id.atlassian.com → Security → API tokens. Kept encrypted.</span>
      </label>
      <div className="form-actions">
        <Button type="submit" size="sm" disabled={busy}><BrandIcon source="jira" /> {busy ? 'Checking…' : account ? 'Reconnect' : 'Connect'}</Button>
        {onClose ? <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button> : null}
      </div>
    </form>
  );
}
