'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { readScope, saveScope } from '../lib/scope-session.js';

/** Says when a Scope a Project proposal is ready, if you have left its page while AI was working. */
export default function ScopeWatcher() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (pathname === '/workflows/scope') return undefined;
    const timer = setInterval(async () => {
      const kept = readScope();
      if (kept?.phase !== 'asking' || !kept.launchId || kept.told) return;
      const answer = await apiFetch(`/workflows/scope/${kept.launchId}`).catch(() => null);
      if (!answer || !['done', 'failed', 'expired'].includes(answer.status) || readScope()?.told) return;
      saveScope({ ...kept, told: true });
      const title = answer.status === 'done' ? 'Proposal ready' : 'AI could not answer';
      const open = () => router.push(`/workflows/scope?launch=${kept.launchId}`);
      toast(title, { duration: Infinity, action: { label: 'Open', onClick: open } });
      if (document.visibilityState !== 'visible' && window.Notification?.permission === 'granted') new window.Notification(title, { tag: 'pm-scope' });
    }, 5000);
    return () => clearInterval(timer);
  }, [pathname, router]);
  return null;
}
