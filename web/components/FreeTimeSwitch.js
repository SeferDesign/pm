'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { freeTimeCookie } from '../lib/theme.js';

/** "Show free time": kept in a cookie for a year (the server draws Today with it), on unless turned off. */
export default function FreeTimeSwitch({ initial }) {
  const router = useRouter();
  const [on, setOn] = useState(initial);
  const change = (event) => {
    const next = event.target.checked;
    setOn(next);
    document.cookie = next ? `${freeTimeCookie}=; path=/; max-age=0; samesite=lax` : `${freeTimeCookie}=0; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  };
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={on} onChange={change} /> Show free time
    </label>
  );
}
