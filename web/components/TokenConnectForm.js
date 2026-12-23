'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { Button, Input } from '@seferdesign/ui';

/**
 * What each provider that connects with a pasted token asks for. GitHub's is for an organisation that does not let pm's OAuth app
 * in; a fine-grained token covers one owner, so a person adds one per organisation. Bitbucket takes the Atlassian email and an API
 * token with scopes.
 */
const forms = {
  github: {
    label: 'GitHub',
    fields: [{ name: 'name', label: 'Name (optional)', placeholder: 'Such as the organisation', required: false }],
    token: { label: 'Personal access token', placeholder: 'github_pat_…' },
    help: 'For organisations that block pm’s app. At github.com → Settings → Developer settings → Personal access tokens, make a fine-grained token for the organisation with read access to Issues, Pull requests, Commit statuses and Checks (write for Issues and Pull requests to start and finish them). If that isn’t possible, use a classic token with the repo scope. It may need the organisation’s approval or SSO authorization. Kept encrypted.'
  },
  bitbucket: {
    label: 'Bitbucket',
    fields: [{ name: 'email', label: 'Email', type: 'email', placeholder: 'Your Atlassian email', required: true }],
    token: { label: 'API token', placeholder: '' },
    help: 'At id.atlassian.com → Security → API tokens → Create API token with scopes, choose Bitbucket and give it read:user:bitbucket, read:repository:bitbucket, read:pullrequest:bitbucket and read:issue:bitbucket. pm only reads with it. Kept encrypted.'
  }
};

/**
 * Connects a GitHub or Bitbucket account with a token. With an `account`, it gives that one a new token (reconnect): what
 * identifies it is already known, so only the token is asked for.
 */
export default function TokenConnectForm({ provider, account = null, onClose = null, done = null }) {
  const router = useRouter();
  const form = forms[provider];
  const [values, setValues] = useState({ name: '', email: account?.login || '', token: '' });
  const [busy, setBusy] = useState(false);
  const set = (field) => (event) => setValues((previous) => ({ ...previous, [field]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const body = provider === 'github' ? { token: values.token, name: values.name, ...(account && { account: account.id }) } : { email: values.email, token: values.token };
      const { account: saved } = await apiFetch(`/accounts/${provider}/token`, { method: 'POST', body });
      toast.success(`${account ? 'Reconnected' : 'Connected'} ${form.label} ${saved.login}`, { description: provider === 'github' ? 'Its repositories are syncing now.' : undefined });
      setValues({ name: '', email: '', token: '' });
      if (done) router.push(done);
      router.refresh();
      onClose?.();
    } catch (error) {
      toast.error(`Could not connect ${form.label}`, { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="record-form">
      {account ? null : form.fields.map((field) => (
        <label key={field.name} className="form-field form-field-wide">
          <span className="form-label">{field.label}</span>
          <Input type={field.type || 'text'} placeholder={field.placeholder} value={values[field.name]} onChange={set(field.name)} required={field.required} autoComplete="off" />
        </label>
      ))}
      <label className="form-field form-field-wide">
        <span className="form-label">{account ? 'New token' : form.token.label}</span>
        <Input type="password" placeholder={form.token.placeholder} value={values.token} onChange={set('token')} required autoComplete="off" />
        <span className="form-help">{form.help}</span>
      </label>
      <div className="form-actions">
        <Button type="submit" size="sm" disabled={busy}><BrandIcon source={provider} /> {busy ? 'Checking…' : account ? 'Reconnect' : 'Connect with token'}</Button>
        {onClose ? <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button> : null}
      </div>
    </form>
  );
}
