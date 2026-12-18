'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarDays, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';

const readOnly = (calendar) => calendar.access_role === 'reader' || calendar.access_role === 'freeBusyReader';

/** Groups calendars by the Google account they belong to, keeping the order they came in. */
export function groupByAccount(calendars) {
  const groups = [];
  for (const calendar of calendars) {
    let group = groups.find((item) => item.account_id === calendar.account_id);
    if (!group) groups.push(group = { account_id: calendar.account_id, login: calendar.account_login, off: Boolean(calendar.account_off), calendars: [] });
    group.calendars.push(calendar);
  }
  return groups;
}

/**
 * Which calendars pm plans around. A calendar you use has its events kept clear when planning (and shown to the AI);
 * one you ignore is never read. Changes save as you click.
 */
export default function CalendarPicker({ calendars, target = null }) {
  const router = useRouter();
  const [list, setList] = useState(calendars);
  const [targetValue, setTargetValue] = useState(target ? `${target.account_id}:${target.calendar_id}` : '');

  const change = (updates) => {
    setList((previous) => previous.map((item) => (updates.has(item.id) ? { ...item, include_busy: updates.get(item.id) } : item)));
  };

  async function set(items, use) {
    const wanted = items.filter((item) => item.include_busy !== use);
    if (!wanted.length) return;
    const was = new Map(wanted.map((item) => [item.id, item.include_busy]));
    change(new Map(wanted.map((item) => [item.id, use])));
    const results = await Promise.allSettled(wanted.map((item) => apiFetch(`/calendars/${item.id}`, { method: 'PATCH', body: { include_busy: use } })));
    const failed = wanted.filter((_, index) => results[index].status === 'rejected');
    if (failed.length) {
      change(new Map(failed.map((item) => [item.id, was.get(item.id)])));
      toast.error('Could not save', { description: results.find((result) => result.status === 'rejected').reason.message });
    }
  }

  // Where booked plans are written. Saves as you choose; blank is each connected account's main calendar.
  async function chooseTarget(value) {
    const before = targetValue;
    setTargetValue(value);
    try {
      const target_calendar = value ? { account_id: Number(value.split(':')[0]), calendar_id: value.slice(value.indexOf(':') + 1) } : null;
      await apiFetch('/planning/settings', { method: 'PATCH', body: { target_calendar } });
      toast.success('Planned events will be added there');
    } catch (failure) {
      setTargetValue(before);
      toast.error('Could not save', { description: failure.message });
    }
  }

  async function sync() {
    try {
      await apiFetch('/calendars/sync', { method: 'POST' });
      toast.success('Calendars refreshed');
      router.refresh();
    } catch (failure) {
      toast.error('Could not refresh calendars', { description: failure.message });
    }
  }

  if (!list.length) {
    return (
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <span className="flex-1">No calendars yet.</span>
        <Button type="button" variant="outline" size="sm" onClick={sync}><RefreshCw aria-hidden="true" /> Refresh list</Button>
      </div>
    );
  }

  const used = list.filter((calendar) => calendar.include_busy).length;
  const offer = list.filter((calendar) => !calendar.account_off);
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm text-muted-foreground">{used} of {offer.length} used for planning. Ignored calendars are never read, so the AI never sees them either.</p>
        <Button type="button" variant="outline" size="sm" onClick={sync}><RefreshCw aria-hidden="true" /> Refresh list</Button>
      </div>
      {groupByAccount(list).map((group) => (
        <div key={group.account_id} className="rounded-md border border-border">
          <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span className="flex-1 truncate font-medium">{group.login}</span>
            {group.off ? (
              <span>Calendars are off for you. Switch them on in <Link href="/connections/accounts" className="underline underline-offset-4">Accounts</Link></span>
            ) : (
              <>
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => set(group.calendars, true)}>Use all</button>
                <span aria-hidden="true">·</span>
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => set(group.calendars, false)}>Ignore all</button>
              </>
            )}
          </div>
          <ul className={`divide-y divide-border ${group.off ? 'opacity-60' : ''}`}>
            {group.calendars.map((calendar) => (
              <li key={calendar.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="size-3 shrink-0 rounded-full border border-border" style={{ background: calendar.color || undefined }} />
                <div className="min-w-0 flex-1">
                  <div className={`truncate font-medium ${calendar.include_busy ? '' : 'text-muted-foreground line-through'}`}>{calendar.name}</div>
                  {readOnly(calendar) ? <div className="text-xs text-muted-foreground">Read only</div> : null}
                </div>
                {group.off ? null : <div className="flex shrink-0 overflow-hidden rounded-md border border-border text-xs" role="group" aria-label={`${calendar.name}: use or ignore`}>
                  <button type="button" aria-pressed={calendar.include_busy} className={`px-2.5 py-1 ${calendar.include_busy ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`} onClick={() => set([calendar], true)}>Use</button>
                  <button type="button" aria-pressed={!calendar.include_busy} className={`px-2.5 py-1 ${calendar.include_busy ? 'text-muted-foreground hover:bg-muted' : 'bg-primary text-primary-foreground'}`} onClick={() => set([calendar], false)}>Ignore</button>
                </div>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <div className="grid gap-1 text-sm">
        <span className="font-medium">Add planned events to</span>
        <RichSelect aria-label="Add planned events to" value={targetValue} onValueChange={chooseTarget}
          options={[
            { value: '', label: 'Main calendar (automatic)', icon: <CalendarDays /> },
            ...offer.filter((calendar) => ['owner', 'writer'].includes(calendar.access_role)).map((calendar) => ({
              value: `${calendar.account_id}:${calendar.google_id}`, label: calendar.name, description: calendar.account_login, icon: <ColorDot color={calendar.color} />
            }))
          ]} />
        <span className="text-xs text-muted-foreground">When you book a plan, its events go on this existing calendar. pm never creates a calendar of its own, and never counts its own events as busy time.</span>
      </div>
    </div>
  );
}
