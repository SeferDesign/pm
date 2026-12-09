'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';

/** One shared setting (`pm settings` changes the same ones), saved as soon as it changes. */
export default function SettingSelect({ name, label, value, options }) {
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  async function change(event) {
    const next = event.target.value;
    setCurrent(next);
    try {
      await apiFetch('/settings', { method: 'PATCH', body: { [name]: next } });
      toast.success('Saved', { description: `${label}: ${options[next]}` });
      router.refresh();
    } catch (error) {
      setCurrent(value);
      toast.error('Could not save', { description: error.message });
    }
  }
  return (
    <label className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <select className="form-select w-40" value={current} onChange={change}>
        {Object.entries(options).map(([option, text]) => <option key={option} value={option}>{text}</option>)}
      </select>
    </label>
  );
}
