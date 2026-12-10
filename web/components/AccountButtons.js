'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { Button } from './ui/button.js';

const labels = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira', google: 'Google', biz: 'Biz' };

/** Sends the browser to GitHub or ClickUp to sign in; they send it back to /connect/<provider>/callback. */
export function ConnectButton({ provider, disabled, returnTo = '/accounts' }) {
  const [busy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    try {
      const { url } = await apiFetch(`/accounts/${provider}/authorize`, { method: 'POST', body: { return_to: returnTo, origin: window.location.origin } });
      window.location.assign(url);
    } catch (error) {
      toast.error(`Could not start ${labels[provider]} sign-in`, { description: error.message });
      setBusy(false);
    }
  }
  return (
    <Button type="button" size="sm" onClick={connect} disabled={disabled || busy}>
      <BrandIcon source={provider} /> {busy ? 'Opening…' : `Connect ${labels[provider]} account`}
    </Button>
  );
}

export function DisconnectButton({ account }) {
  const router = useRouter();
  async function disconnect() {
    if (!window.confirm(`Disconnect ${labels[account.provider]} ${account.login}? Projects pinned to it go back to using any account.`)) return;
    try {
      await apiFetch(`/accounts/${account.id}`, { method: 'DELETE' });
      toast.success(`Disconnected ${account.login}`);
      router.refresh();
    } catch (error) {
      toast.error('Could not disconnect', { description: error.message });
    }
  }
  return (
    <Button type="button" variant="ghost" size="sm" onClick={disconnect}>
      <Unplug aria-hidden="true" /> Disconnect
    </Button>
  );
}
