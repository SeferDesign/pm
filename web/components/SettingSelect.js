'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { RichSelect } from '@seferdesign/ui';

/** One shared setting (the Apple apps change the same ones), saved as soon as it changes. `endpoint` is where it lives: `/settings` (shared by everyone) or `/preferences` (yours alone). */
export default function SettingSelect({ name, label, value, options, icons = {}, endpoint = '/settings' }) {
  const router = useRouter();
  const [current, setCurrent] = useState(value);
  async function change(next) {
    setCurrent(next);
    try {
      await apiFetch(endpoint, { method: 'PATCH', body: { [name]: next } });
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
