'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '../lib/client-api.js';

/** Looking at the page is looking at the changes: say so once it has been shown. */
export default function MarkChangesSeen({ unseen }) {
  const router = useRouter();
  useEffect(() => {
    if (!unseen) return undefined;
    const timer = setTimeout(() => apiFetch('/changes/seen', { method: 'POST' }).then(() => router.refresh()).catch(() => {}), 1500);
    return () => clearTimeout(timer);
  }, [unseen, router]);
  return null;
}
