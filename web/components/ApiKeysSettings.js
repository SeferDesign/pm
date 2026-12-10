'use client';

import { useState } from 'react';
import { Copy, Eye, KeyRound, Pencil, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { browserApiBaseUrl } from '../lib/client-api.js';
import { useLocale } from './LocaleProvider.js';

const businessTimeZone = process.env.NEXT_PUBLIC_TIMEZONE;
import { Alert, AlertDescription } from './ui/alert.js';
import { Badge } from './ui/badge.js';
import RichSelect from './RichSelect.js';
import { Button } from './ui/button.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table.js';

function formatDateTime(value, locale) {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Never';
  return new Intl.DateTimeFormat(locale || undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: businessTimeZone
  }).format(date);
}

const accessOptions = [
  { value: 'read write', label: 'Read and write', icon: <Pencil /> },
  { value: 'read', label: 'Read only', icon: <Eye /> }
];

function AccessSelect({ value, onChange, className = '', disabled = false, 'aria-label': ariaLabel = 'Access' }) {
  return <RichSelect className={className} aria-label={ariaLabel} value={value} disabled={disabled} options={accessOptions} onValueChange={(next) => onChange({ target: { value: next } })} />;
}

function generateApiKeyValue() {
  const bytes = new Uint8Array(24);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  const suffix = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `sbk_${suffix}`;
}

async function requestJson(path, options) {
  const response = await fetch(path, {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {})
    }
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error || `Request failed (${response.status})`);
  return body;
}

async function copyMcpUrl(url) {
  try {
    await navigator.clipboard.writeText(url);
    toast.success('MCP URL copied to clipboard.');
  } catch {
    toast.error('Could not copy the MCP URL.');
  }
}

export default function ApiKeysSettings({ initialKeys, initialGrants, mcpUrl = null }) {
  const locale = useLocale();
  const [keys, setKeys] = useState(Array.isArray(initialKeys) ? initialKeys : []);
  const [grants, setGrants] = useState(Array.isArray(initialGrants) ? initialGrants : []);
  const [newLabel, setNewLabel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [newScope, setNewScope] = useState('read write');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function populateGeneratedKey() {
    setNewKey(generateApiKeyValue());
    setError('');
    setMessage('Generated a new API key value. Save to create it.');
  }

  async function createKey(event) {
    event.preventDefault();
    setBusy('create');
    setError('');
    setMessage('');
    try {
      const created = await requestJson(`${browserApiBaseUrl}/auth/api-keys`, {
        method: 'POST',
        body: JSON.stringify({ label: newLabel, key: newKey, scope: newScope })
      });
      setKeys((previous) => [created, ...previous]);
      setNewLabel('');
      setNewKey('');
      setNewScope('read write');
      toast.success('API key created.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateKey(id, label, key, scope) {
    setBusy(`save:${id}`);
    setError('');
    setMessage('');
    try {
      const updated = await requestJson(`${browserApiBaseUrl}/auth/api-keys/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ label, key, scope })
      });
      setKeys((previous) => previous.map((entry) => (entry.id === id ? updated : entry)));
      toast.success('API key updated.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function deleteKey(id) {
    setBusy(`delete:${id}`);
    setError('');
    setMessage('');
    try {
      const response = await fetch(`${browserApiBaseUrl}/auth/api-keys/${id}`, { method: 'DELETE', credentials: 'include' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || `Request failed (${response.status})`);
      }
      setKeys((previous) => previous.filter((entry) => entry.id !== id));
      toast.success('API key deleted.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnectApp(id) {
    setBusy(`disconnect:${id}`);
    setError('');
    try {
      const response = await fetch(`${browserApiBaseUrl}/auth/oauth/grants/${id}`, { method: 'DELETE', credentials: 'include' });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        throw new Error(body?.error || `Request failed (${response.status})`);
      }
      setGrants((previous) => previous.filter((entry) => entry.id !== id));
      toast.success('App disconnected.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="grid w-full max-w-4xl gap-5">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Card>
        <CardHeader>
          <CardTitle>Create API key</CardTitle>
          <CardDescription>Create a bearer key for scripts and integrations, with full or read-only access.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={createKey}>
            <label className="form-field">
              <span className="form-label">Label</span>
              <Input
                name="label"
                type="text"
                maxLength={255}
                value={newLabel}
                onChange={(event) => setNewLabel(event.target.value)}
                required
              />
            </label>
            <label className="form-field">
              <span className="form-label">Key</span>
              <Input
                name="key"
                type="text"
                maxLength={255}
                value={newKey}
                onChange={(event) => setNewKey(event.target.value)}
                required
              />
            </label>
            <label className="form-field">
              <span className="form-label">Access</span>
              <AccessSelect name="scope" value={newScope} onChange={(event) => setNewScope(event.target.value)} />
              <span className="text-sm text-muted-foreground">Read only keys can view records but cannot create, change, delete or send anything.</span>
            </label>
            {message && <Alert role="status" variant="info"><AlertDescription>{message}</AlertDescription></Alert>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" type="button" disabled={Boolean(busy)} onClick={populateGeneratedKey}><KeyRound className="size-4" aria-hidden="true" />Generate key</Button>
              <Button aria-busy={busy === 'create'} type="submit" disabled={Boolean(busy)}>{busy === 'create' ? <Spinner /> : <KeyRound className="size-4" aria-hidden="true" />}{busy === 'create' ? 'Saving...' : 'Create key'}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>MCP server</CardTitle>
          <CardDescription>Add this URL to an MCP client so an AI can read your tasks and plans, and change them when you allow it. Clients that support OAuth, such as claude.ai, sign you in and ask what they may do. Others can send an API key as a bearer token.</CardDescription>
        </CardHeader>
        <CardContent>
          {mcpUrl ? (
            <div className="flex flex-wrap gap-2">
              <Input className="min-w-0 flex-1 font-mono" readOnly value={mcpUrl} aria-label="MCP server URL" onFocus={(event) => event.target.select()} />
              <Button variant="outline" type="button" onClick={() => copyMcpUrl(mcpUrl)}><Copy className="size-4" aria-hidden="true" />Copy</Button>
            </div>
          ) : <p className="text-sm text-muted-foreground">Set PUBLIC_API_URL (the API&apos;s public address) to show the address to add.</p>}
        </CardContent>
      </Card>

      {grants.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Connected apps</CardTitle>
            <CardDescription>Apps you have allowed to use your account with OAuth. Disconnecting one revokes its access straight away.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="table-wrap">
              <Table className="data-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>App</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Connected</TableHead>
                    <TableHead>Last used</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grants.map((grant) => (
                    <TableRow key={grant.id}>
                      <TableCell className="primary-cell">{grant.client_name}</TableCell>
                      <TableCell>
                        <Badge variant={String(grant.scope).split(' ').includes('write') ? 'warning' : 'secondary'}>
                          {String(grant.scope).split(' ').includes('write') ? 'Read and write' : 'Read only'}
                        </Badge>
                      </TableCell>
                      <TableCell>{formatDateTime(grant.created_at, locale)}</TableCell>
                      <TableCell>{formatDateTime(grant.last_used_at, locale)}</TableCell>
                      <TableCell>
                        <div className="resource-actions">
                          <Button size="sm" variant="destructive" type="button" disabled={Boolean(busy)} aria-busy={busy === `disconnect:${grant.id}`} onClick={() => disconnectApp(grant.id)}>{busy === `disconnect:${grant.id}` ? <Spinner /> : <Trash2 className="size-4" aria-hidden="true" />}Disconnect</Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {keys.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Existing API keys</CardTitle>
            <CardDescription>Rename, rotate, change the access of, or remove keys used by your integrations.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="table-wrap">
              <Table className="data-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Label</TableHead>
                    <TableHead>Key</TableHead>
                    <TableHead>Access</TableHead>
                    <TableHead>Last used</TableHead>
                    <TableHead>Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {keys.map((entry) => (
                    <ApiKeyRow
                      busy={busy}
                      entry={entry}
                      key={entry.id}
                      onDelete={deleteKey}
                      onSave={updateKey}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

function ApiKeyRow({ entry, onSave, onDelete, busy }) {
  const locale = useLocale();
  const [label, setLabel] = useState(entry.label || '');
  const [key, setKey] = useState(entry.key || '');
  const [scope, setScope] = useState(entry.scope || 'read write');

  return (
    <TableRow>
      <TableCell className="primary-cell">
        <Input value={label} maxLength={255} onChange={(event) => setLabel(event.target.value)} aria-label={`Label for API key ${entry.id}`} />
      </TableCell>
      <TableCell>
        <Input value={key} maxLength={255} onChange={(event) => setKey(event.target.value)} aria-label={`Key value for API key ${entry.id}`} />
      </TableCell>
      <TableCell>
        <AccessSelect value={scope} onChange={(event) => setScope(event.target.value)} aria-label={`Access for API key ${entry.id}`} />
      </TableCell>
      <TableCell>{formatDateTime(entry.last_used_at, locale)}</TableCell>
      <TableCell>
        <div className="resource-actions">
          <Button size="sm" type="button" disabled={Boolean(busy)} aria-busy={busy === `save:${entry.id}`} onClick={() => onSave(entry.id, label, key, scope)}>{busy === `save:${entry.id}` ? <Spinner /> : <Save className="size-4" aria-hidden="true" />}Save</Button>
          <Button size="sm" variant="destructive" type="button" disabled={Boolean(busy)} aria-busy={busy === `delete:${entry.id}`} onClick={() => onDelete(entry.id)}>{busy === `delete:${entry.id}` ? <Spinner /> : <Trash2 className="size-4" aria-hidden="true" />}Delete</Button>
        </div>
      </TableCell>
    </TableRow>
  );
}
