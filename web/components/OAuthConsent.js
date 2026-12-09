'use client';

import { useState } from 'react';
import { Eye, Pencil } from 'lucide-react';
import { browserApiBaseUrl } from '../lib/client-api.js';
import { Alert, AlertDescription } from './ui/alert.js';
import { Button } from './ui/button.js';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './ui/card.js';
import { Spinner } from './ui/spinner.js';

export const scopeDetails = {
  read: { label: 'Read', icon: Eye, description: 'View clients, invoices, expenses, time and reports.' },
  write: { label: 'Write', icon: Pencil, description: 'Create, edit and delete records, and send invoices.' }
};

export default function OAuthConsent({ request, client, destination, availableScopes, selectedScopes }) {
  const [granted, setGranted] = useState(selectedScopes);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  function toggle(scope) {
    setGranted((previous) => (previous.includes(scope) ? previous.filter((item) => item !== scope) : [...previous, scope]));
  }

  async function decide(approve) {
    setBusy(approve ? 'approve' : 'deny');
    setError('');
    try {
      const response = await fetch(`${browserApiBaseUrl}/auth/oauth/authorization`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, approve, granted_scopes: granted })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
      // Leave the page for the app's own address; if it is a desktop app, the tab stays open behind it.
      window.location.assign(body.redirect_to);
    } catch (cause) {
      setError(cause.message);
      setBusy('');
    }
  }

  return (
    <Card className="w-full max-w-[460px]">
      <CardHeader>
        <CardTitle>Connect {client.client_name}?</CardTitle>
        <CardDescription>
          <strong>{client.client_name}</strong> wants to use your pm account. Choose what it may do.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {availableScopes.map((scope) => {
          const { label, icon: Icon, description } = scopeDetails[scope];
          const required = scope === 'read';
          return (
            <label className="flex items-start gap-3 rounded-md border border-border p-3" key={scope}>
              <input
                className="mt-1 size-4"
                type="checkbox"
                name={scope}
                checked={granted.includes(scope)}
                disabled={required || Boolean(busy)}
                onChange={() => toggle(scope)}
              />
              <span className="grid gap-0.5">
                <span className="flex items-center gap-1.5 font-medium"><Icon className="size-4" aria-hidden="true" />{label}{required && <span className="text-xs font-normal text-muted-foreground">(always included)</span>}</span>
                <span className="text-sm text-muted-foreground">{description}</span>
              </span>
            </label>
          );
        })}
        {destination && <p className="text-sm text-muted-foreground">After you choose, you&apos;ll be sent back to <strong>{destination}</strong>. You can disconnect it any time under Settings › Account › API Keys.</p>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      </CardContent>
      <CardFooter className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" type="button" disabled={Boolean(busy)} onClick={() => decide(false)}>{busy === 'deny' && <Spinner />}Deny</Button>
        <Button type="button" disabled={Boolean(busy)} aria-busy={busy === 'approve'} onClick={() => decide(true)}>{busy === 'approve' && <Spinner />}Allow</Button>
      </CardFooter>
    </Card>
  );
}
