'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Globe, Mail, Mails } from 'lucide-react';
import { RichSelect } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';

/**
 * What one Google account is used for, by you (SDC-246): its calendars (planning, free time, booking) and its Gmail
 * inbox (Needs Me). Each person chooses for themselves, so two people can use the same account differently, and one
 * person can read email from two accounts but plan around one. With email, also where its links open. Changes save as you click.
 */
const clients = {
  web: { label: 'Gmail on the web', icon: <Globe aria-hidden="true" /> },
  apple_mail: { label: 'Mail', icon: <Mail aria-hidden="true" /> },
  mimestream: { label: 'Mimestream', icon: <Mails aria-hidden="true" /> }
};

export default function GoogleAccountSwitches({ accountId, calendar, email, emailClient = 'web' }) {
  const router = useRouter();
  const [value, setValue] = useState({ calendar, email, email_client: emailClient });
  async function change(key, on) {
    const before = value;
    setValue({ ...value, [key]: on });
    try {
      await apiFetch('/preferences', { method: 'PATCH', body: { google_accounts: { [accountId]: { [key]: on } } } });
      router.refresh();
    } catch (error) {
      setValue(before);
      toast.error('Could not change that', { description: error.message });
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
      <span className="text-xs text-muted-foreground">Use for you:</span>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="size-4" checked={value.calendar} onChange={(event) => change('calendar', event.target.checked)} />
        Calendar
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" className="size-4" checked={value.email} onChange={(event) => change('email', event.target.checked)} />
        Email
      </label>
      {value.email ? (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Open in</span>
          <RichSelect className="w-48" aria-label="Open email in" value={value.email_client} onValueChange={(next) => change('email_client', next)}
            options={Object.entries(clients).map(([option, { label, icon }]) => ({ value: option, label, icon }))} />
        </div>
      ) : null}
    </div>
  );
}
