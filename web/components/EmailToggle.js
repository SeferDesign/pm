'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, Mail, MailX, Settings } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from './ui/dropdown-menu.js';

/**
 * Needs Me's email filter (SDC-246): a menu of your Google accounts, each with its email on or off. It reads "Email Included"
 * when any account's email is on. The choice is yours alone, and every account starts off.
 */
export default function EmailToggle({ accounts = [] }) {
  const router = useRouter();
  const [list, setList] = useState(accounts);
  const [busy, setBusy] = useState(false);
  const on = list.some((account) => account.email);

  async function toggle(account) {
    const before = list;
    setList(list.map((item) => (item.account_id === account.account_id ? { ...item, email: !item.email } : item)));
    setBusy(true);
    try {
      await apiFetch('/preferences', { method: 'PATCH', body: { google_accounts: { [account.account_id]: { email: !account.email } } } });
      router.refresh();
    } catch (error) {
      setList(before);
      toast.error('Could not change that', { description: error.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* In the filter bar (SDC-281), as the filters beside it: only the icon while email is included, and what it is while it is not. */}
        <Button type="button" variant={on ? 'secondary' : 'outline'} size="sm" className={on ? 'border border-info/50 px-2.5 text-info [&_svg:not([class*="size-"])]:size-4' : ''} disabled={busy}
          aria-label={on ? 'Email included' : 'Email excluded'} title={on ? 'Email included: choose which accounts' : undefined}>
          <Mail aria-hidden="true" />{on ? null : ' Email Excluded'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuGroups groups={[
          [<DropdownMenuLabel key="label">Google accounts to read email from</DropdownMenuLabel>,
            ...list.map((account) => (
              <DropdownMenuItem key={account.account_id} disabled={account.disabled} onSelect={(event) => { event.preventDefault(); toggle(account); }}>
                {account.email ? <Mail aria-hidden="true" /> : <MailX aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{account.login}</span>
                {account.email ? <Check className="text-info" aria-label="Included" /> : <span className="text-xs text-muted-foreground">Off</span>}
              </DropdownMenuItem>
            ))],
          [<DropdownMenuItem key="accounts" asChild><Link href="/connections/accounts"><Settings aria-hidden="true" /> {list.length ? 'Manage Google accounts' : 'Connect a Google account'}</Link></DropdownMenuItem>]
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
