'use client';

import { useState } from 'react';
import { CircleCheck, CircleX } from 'lucide-react';
import { browserApiBaseUrl } from '../lib/client-api.js';
import { scopeDetails } from './OAuthConsent.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Button } from './ui/button.js';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './ui/card.js';
import { Spinner } from './ui/spinner.js';

export default function DeviceConsent({ userCode, client, availableScopes, selectedScopes }) {
  const [granted, setGranted] = useState(selectedScopes);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState('');

  function toggle(scope) {
    setGranted((previous) => (previous.includes(scope) ? previous.filter((item) => item !== scope) : [...previous, scope]));
  }

  async function decide(approve) {
    setBusy(approve ? 'approve' : 'deny');
    setError('');
    try {
      const response = await fetch(`${browserApiBaseUrl}/auth/oauth/device`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_code: userCode, approve, granted_scopes: granted })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
      setOutcome(approve ? 'approved' : 'denied');
    } catch (cause) {
      setError(cause.message);
      setBusy('');
    }
  }

  if (outcome) {
    const approved = outcome === 'approved';
    const Icon = approved ? CircleCheck : CircleX;
    return (
      <Card className="w-full max-w-[460px]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Icon className="size-5" aria-hidden="true" />{approved ? `${client.client_name} is connected` : 'Request denied'}</CardTitle>
          <CardDescription>{approved ? 'You can close this page and go back to your terminal.' : 'Nothing was connected. You can close this page.'}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-[460px]">
      <CardHeader>
        <CardTitle>Connect {client.client_name}?</CardTitle>
        <CardDescription>
          Check that this code matches the one on your screen: <strong className="font-mono tracking-widest">{userCode}</strong>. Only continue if you just started this yourself.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {availableScopes.map((scope) => {
          const { label, icon: Icon, description } = scopeDetails[scope];
          const required = scope === 'read';
          return (
            <label className="flex items-start gap-3 rounded-md border border-border p-3" key={scope}>
              <input className="mt-1 size-4" type="checkbox" name={scope} checked={granted.includes(scope)} disabled={required || Boolean(busy)} onChange={() => toggle(scope)} />
              <span className="grid gap-0.5">
                <span className="flex items-center gap-1.5 font-medium"><Icon className="size-4" aria-hidden="true" />{label}{required && <span className="text-xs font-normal text-muted-foreground">(always included)</span>}</span>
                <span className="text-sm text-muted-foreground">{description}</span>
              </span>
            </label>
          );
        })}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      </CardContent>
      <CardFooter className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" type="button" disabled={Boolean(busy)} onClick={() => decide(false)}>{busy === 'deny' && <Spinner />}Deny</Button>
        <Button type="button" disabled={Boolean(busy)} aria-busy={busy === 'approve'} onClick={() => decide(true)}>{busy === 'approve' && <Spinner />}Allow</Button>
      </CardFooter>
    </Card>
  );
}
