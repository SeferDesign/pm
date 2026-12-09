'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import RichSelect from './RichSelect.js';

/** One shared setting (`pm settings` changes the same ones), saved as soon as it changes. */
export default function SettingSelect({ name, label, value, options, icons = {} }) {
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  async function change(next) {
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
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">{label}</span>
      <RichSelect className="w-44" aria-label={label} value={current} onValueChange={change}
        options={Object.entries(options).map(([option, text]) => ({ value: option, label: text, icon: icons[option] }))} />
    </div>
  );
}
