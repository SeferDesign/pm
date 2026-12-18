'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Mail } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';

/** Needs Me's "Include email" (SDC-246): your Google inbox's Primary tab joins the list. It is yours alone, and off until you turn it on. */
export default function EmailToggle({ on }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      await apiFetch('/preferences', { method: 'PATCH', body: { include_email: !on } });
      router.refresh();
    } catch (error) {
      toast.error('Could not change that', { description: error.message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button type="button" variant={on ? 'secondary' : 'outline'} size="sm" className={`h-8 rounded-full ${on ? 'border border-info/50 text-info' : ''}`} aria-label="Include email" aria-pressed={on} disabled={busy} onClick={toggle}
      title={on ? 'Email from Gmail is on this list. Click to take it off' : 'Add your Gmail inbox to this list'}>
      <Mail aria-hidden="true" /> Email
    </Button>
  );
}
