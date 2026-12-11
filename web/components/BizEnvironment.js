'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { progressToast } from '../lib/progress.js';

const labels = { live: 'Live', local: 'Local', custom: 'Custom (set in .env)' };

/** Which Biz to connect to. Switching drops the Biz account and the ties to its clients, so it asks first. */
export default function BizEnvironment({ environment, environments, webUrl, connected }) {
  const router = useRouter();
  const [current, setCurrent] = useState(environment);

  async function change(event) {
    const next = event.target.value;
    if (next === current) return;
    const send = (force) => apiFetch('/settings', { method: 'PATCH', body: { biz_environment: next, force } });
    try {
      await send(false).catch(async (error) => {
        if (!/Confirm to go ahead/.test(error.message)) throw error;
        if (!window.confirm(error.message.replace(/\. Confirm to go ahead$/, '.'))) throw Object.assign(new Error('cancelled'), { quiet: true });
        await send(true);
      });
      setCurrent(next);
      progressToast(`Connecting to ${next} Biz`, { description: connected ? 'Connect your account again below.' : undefined });
      router.refresh();
    } catch (error) {
      setCurrent(environment);
      if (!error.quiet) toast.error('Could not switch', { description: error.message });
    }
  }

  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">Connect to</span>
      <select className="form-select w-56" value={current} onChange={change} disabled={environments.length < 2}>
        {environments.map((name) => <option key={name} value={name}>{labels[name] || name}</option>)}
      </select>
      <span className="text-xs text-muted-foreground">{webUrl}</span>
    </label>
  );
}
