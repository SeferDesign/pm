'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Plus, Power, PowerOff, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { syncSources } from '../lib/client-sync.js';
import { accountState } from '../lib/accounts.js';
import { Button, ContextMenu, DropdownMenuItem } from '@seferdesign/ui';
import { startSignIn } from './AccountButtons.js';
import { ConnectionRow } from './ConnectionRows.js';

/** Sign in again; an account that holds a token gives a new one on its own page. */
function useReconnect() {
  const router = useRouter();
  return (account) => (account.token ? router.push(`/connections/accounts/${account.id}`) : startSignIn(account.provider, `/connections/accounts/${account.id}`));
}

const addAccount = (provider) => (
  <DropdownMenuItem key="add" asChild><Link href={`/connections/accounts/new/${provider}`}><Plus aria-hidden="true" /> Add account</Link></DropdownMenuItem>
);

function ReconnectButton({ account, onClick }) {
  return accountState(account) === 'needs_reconnect'
    ? <Button type="button" size="sm" variant="outline" onClick={onClick} aria-label={`Reconnect ${account.login}`}><RefreshCw aria-hidden="true" /> Reconnect</Button>
    : null;
}

/** A source on the Sources page, with a right-click menu. */
export function SourceRow({ source, configured, account, ...row }) {
  const router = useRouter();
  const reconnect = useReconnect();
  const sync = async () => { if (await syncSources({ source })) router.refresh(); };
  return (
    <ContextMenu groups={() => [[
      configured ? <DropdownMenuItem key="sync" onSelect={sync}><RefreshCw aria-hidden="true" /> Sync</DropdownMenuItem> : null,
      account ? <DropdownMenuItem key="reconnect" onSelect={() => reconnect(account)}><RefreshCw aria-hidden="true" /> Reconnect {account.login}</DropdownMenuItem> : null,
      addAccount(source)
    ]]}>
      <ConnectionRow {...row} />
    </ContextMenu>
  );
}

/** A connected account: Reconnect on the row when it is broken, the rest in its right-click menu. */
export function AccountRow({ account, ...row }) {
  const router = useRouter();
  const reconnect = useReconnect();
  async function toggle() {
    try {
      const result = await apiFetch(`/accounts/${account.id}/${account.disabled ? 'enable' : 'disable'}`, { method: 'POST' });
      if (account.disabled && result.working === false) return reconnect(account);
      router.refresh();
    } catch (error) {
      toast.error(`Could not ${account.disabled ? 'enable' : 'disable'} ${account.login}`, { description: error.message });
    }
  }
  const sync = async () => { if (await syncSources({ source: account.provider })) router.refresh(); };
  return (
    <ContextMenu groups={() => [
      [
        account.disabled ? null : <DropdownMenuItem key="sync" onSelect={sync}><RefreshCw aria-hidden="true" /> Sync</DropdownMenuItem>,
        <DropdownMenuItem key="reconnect" onSelect={() => reconnect(account)}><RefreshCw aria-hidden="true" /> Reconnect</DropdownMenuItem>,
        <DropdownMenuItem key="toggle" onSelect={toggle}>{account.disabled ? <Power aria-hidden="true" /> : <PowerOff aria-hidden="true" />} {account.disabled ? 'Enable' : 'Disable'}</DropdownMenuItem>
      ],
      [addAccount(account.provider)]
    ]}>
      <ConnectionRow {...row} action={accountState(account) === 'needs_reconnect' ? <ReconnectButton account={account} onClick={() => reconnect(account)} /> : null} />
    </ContextMenu>
  );
}
