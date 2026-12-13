'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Power, PowerOff, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { accountState } from '../lib/accounts.js';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import JiraConnectForm from './JiraConnectForm.js';
import TokenConnectForm from './TokenConnectForm.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';

const labels = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira', bitbucket: 'Bitbucket', google: 'Google', biz: 'Biz' };

/** Sends the browser to the provider's sign-in page; it sends it back to /connect/<provider>/callback. False if it could not start. */
async function startSignIn(provider, returnTo = '/connections/accounts') {
  try {
    const { url } = await apiFetch(`/accounts/${provider}/authorize`, { method: 'POST', body: { return_to: returnTo, origin: window.location.origin } });
    window.location.assign(url);
    return true;
  } catch (error) {
    toast.error(`Could not start ${labels[provider]} sign-in`, { description: error.message });
    return false;
  }
}

/** Sends the browser to GitHub or ClickUp to sign in; they send it back to /connect/<provider>/callback. */
export function ConnectButton({ provider, disabled, returnTo = '/connections/accounts' }) {
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    if (!(await startSignIn(provider, returnTo))) setBusy(false);
  }
  return (
    <Button type="button" size="sm" onClick={connect} disabled={disabled || busy}>
      <BrandIcon source={provider} /> {busy ? 'Opening…' : `Connect ${labels[provider]} account`}
    </Button>
  );
}

const statusBadges = {
  disabled: { variant: 'outline', text: 'Disabled' },
  ok: { variant: 'success', text: 'Connected' },
  needs_reconnect: { variant: 'danger', text: 'Needs reconnecting' },
  unknown: { variant: 'secondary', text: 'Not checked yet' }
};

export function AccountStatus({ account }) {
  const { variant, text } = statusBadges[accountState(account)];
  return <Badge variant={variant}>{text}</Badge>;
}

/**
 * What can be done to a connected account: check that it still works, reconnect it (sign in again; for Jira, give a new API
 * token; likewise for a GitHub token account and Bitbucket), switch it off and on (switching on tests it first, and starts the reconnect when it no longer works), or delete it.
 */
export function AccountActions({ account }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [tokenForm, setTokenForm] = useState(false);
  const label = `${labels[account.provider]} ${account.login}`;

  /** Sign in again as this account: the provider's page, or for an account that holds a token, a form for a new one. */
  async function reconnect() {
    if (account.token) return setTokenForm(true);
    setBusy('reconnect');
    if (!(await startSignIn(account.provider))) setBusy(null);
  }

  async function run(action, work) {
    setBusy(action);
    try {
      await work();
    } catch (error) {
      toast.error(`Could not ${action} ${account.login}`, { description: error.message });
    } finally {
      setBusy(null);
    }
  }

  const check = () => run('check', async () => {
    const result = await apiFetch(`/accounts/${account.id}/check`, { method: 'POST' });
    if (result.status === 'ok') toast.success(`${label} works`);
    else if (result.status === 'needs_reconnect') toast.error(`${label} needs connecting again`, { description: result.message });
    else toast.warning(`Could not check ${label}`, { description: result.message });
    router.refresh();
  });

  const toggle = () => run(account.disabled ? 'enable' : 'disable', async () => {
    if (!account.disabled) {
      await apiFetch(`/accounts/${account.id}/disable`, { method: 'POST' });
      toast.success(`Disabled ${label}`, { description: 'pm stops using it until you enable it again.' });
      return router.refresh();
    }
    const result = await apiFetch(`/accounts/${account.id}/enable`, { method: 'POST' });
    if (result.working) {
      toast.success(`Enabled ${label}`, { description: 'Its projects are syncing now.' });
      return router.refresh();
    }
    // It no longer works: it stays off, and signing in again turns it back on.
    toast.error(`${label} no longer works`, { description: account.token ? 'Give a new token to reconnect it.' : 'Sign in again to reconnect it.' });
    router.refresh();
    return reconnect();
  });

  async function remove() {
    if (!window.confirm(`Delete ${label}? pm forgets it, and projects pinned to it go back to using any account. This does not revoke its access at ${labels[account.provider]}.`)) return;
    await run('delete', async () => {
      await apiFetch(`/accounts/${account.id}`, { method: 'DELETE' });
      toast.success(`Deleted ${label}`);
      router.refresh();
    });
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" variant="ghost" size="sm" className="px-2" onClick={check} disabled={Boolean(busy)}>
          <ShieldCheck aria-hidden="true" /> {busy === 'check' ? 'Checking…' : 'Check'}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="px-2" onClick={reconnect} disabled={Boolean(busy)}>
          <RefreshCw aria-hidden="true" /> {busy === 'reconnect' ? 'Opening…' : 'Reconnect'}
        </Button>
        <Button type="button" variant="ghost" size="sm" className="px-2" onClick={toggle} disabled={Boolean(busy)}>
          {account.disabled ? <Power aria-hidden="true" /> : <PowerOff aria-hidden="true" />}
          {busy === 'enable' ? 'Testing…' : account.disabled ? 'Enable' : 'Disable'}
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-9 shrink-0 text-danger hover:text-danger" onClick={remove} disabled={Boolean(busy)} aria-label={`Delete ${label}`} title="Delete">
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
      {tokenForm ? (account.provider === 'jira'
        ? <JiraConnectForm account={account} onClose={() => setTokenForm(false)} />
        : <TokenConnectForm provider={account.provider} account={account} onClose={() => setTokenForm(false)} />) : null}
    </div>
  );
}
