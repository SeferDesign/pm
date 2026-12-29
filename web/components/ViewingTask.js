'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../lib/client-api.js';

/**
 * While a task's page is on screen, says so every half minute (the Mac helper then checks its pull request that often) and reads the
 * page again when something changed. Stops when the tab is hidden or the page is left.
 */
export default function ViewingTask({ id }) {
  const router = useRouter();
  useEffect(() => {
    let version;
    const look = async () => {
      if (document.visibilityState !== 'visible') return;
      const found = await apiFetch(`/pulse?task=${id}`, { signIn: false }).catch(() => null);
      if (!found) return;
      if (version && found.version !== version) router.refresh();
      version = found.version;
    };
    look();
    const timer = setInterval(look, 30_000);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [id, router]);
  return null;
}
