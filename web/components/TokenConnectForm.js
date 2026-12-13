'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

/**
 * What each provider that connects with a pasted token asks for. GitHub's is for an organisation that does not let pm's OAuth app
 * in; a fine-grained token covers one owner, so a person adds one per organisation. Bitbucket takes the Atlassian email and an API
 * token with scopes.
 */
const forms = {
  github: {
    label: 'GitHub',
    fields: [{ name: 'name', label: 'GitHub token name', placeholder: 'What it is for, such as the organisation (optional)', required: false }],
    token: { label: 'GitHub personal access token', placeholder: 'github_pat_…' },
    help: 'For repositories whose organisation does not let pm\'s app in. Make a token at github.com → Settings → Developer settings → Personal access tokens. A fine-grained token is tighter: choose the organisation as resource owner, its repositories, and read access to Issues, Pull requests, Commit statuses and Checks (plus write access to Issues and Pull requests to start and finish them). If the organisation is not offered, or its repositories are not listed under Select repositories (it has not allowed fine-grained tokens, or you are an outside collaborator), make a Tokens (classic) token with the repo scope instead. The organisation may need to approve it, or you to authorize it for SSO. It is kept encrypted.'
  },
  bitbucket: {
    label: 'Bitbucket',
    fields: [{ name: 'email', label: 'Bitbucket email', type: 'email', placeholder: 'Your Atlassian email', required: true }],
    token: { label: 'Bitbucket API token', placeholder: 'API token' },
    help: 'At id.atlassian.com → Security → API tokens → Create API token with scopes, choose Bitbucket and give it read:user:bitbucket, read:repository:bitbucket, read:pullrequest:bitbucket and read:issue:bitbucket. It sees every workspace you belong to, including ones you do not own. pm only reads with it (it never writes to Bitbucket), and keeps it encrypted.'
  }
};

/**
 * Connects a GitHub or Bitbucket account with a token. With an `account`, it gives that one a new token (reconnect): what
 * identifies it is already known, so only the token is asked for.
 */
export default function TokenConnectForm({ provider, account = null, onClose = null }) {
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
      router.refresh();
      onClose?.();
    } catch (error) {
      toast.error(`Could not connect ${form.label}`, { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-2">
      {account ? null : form.fields.map((field) => (
        <Input key={field.name} aria-label={field.label} type={field.type || 'text'} placeholder={field.placeholder} value={values[field.name]} onChange={set(field.name)} required={field.required} autoComplete="off" />
      ))}
      <Input aria-label={form.token.label} type="password" placeholder={account ? `New token for ${account.login}` : form.token.placeholder} value={values.token} onChange={set('token')} required autoComplete="off" />
      <p className="text-xs text-muted-foreground">{form.help}</p>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}><BrandIcon source={provider} /> {busy ? 'Checking…' : account ? `Reconnect ${form.label} account` : `Connect ${form.label} account with a token`}</Button>
        {onClose ? <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button> : null}
      </div>
    </form>
  );
}
