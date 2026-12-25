'use client';

import { useEffect, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { Spinner } from '@seferdesign/ui';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import { asked, recommendation } from '../lib/recommend.js';

/** How long a card is in front before the AI is asked, so skipping through the loop asks nothing. */
const settleMs = 800;

/**
 * What the AI would choose on a card: `request` is `{ choices, task_id | context, why }`, or null while the card is not ready or has nothing
 * to ask. `about` is what the answer depends on besides the choices: when it changes, it is asked again.
 */
export function useRecommendation(about, request) {
  const key = request && request.choices.length > 1 ? JSON.stringify([about, request.choices]) : null;
  const [found, setFound] = useState({ key: null, value: null });
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    const timer = setTimeout(() => {
      recommendation(apiFetch, key, { ...request, today: today() }).then((value) => current && setFound({ key, value }));
    }, asked(key) ? 0 : settleMs);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const answered = key !== null && found.key === key;
  return { pick: answered ? found.value : null, pending: key !== null && !answered };
}

/** The line above a card's actions: what the AI would do and why, or that it is still choosing. */
export default function Recommendation({ pick, pending }) {
  if (pending) return <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner className="size-4" aria-hidden="true" />AI is choosing…</p>;
  if (!pick) return null;
  return (
    <p className="flex items-start gap-2 text-sm" role="status" data-testid="decision-recommendation">
      <Lightbulb className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
      <span><span className="font-medium text-info">AI recommends {pick.choice.replace(/…$/, '')}.</span> {pick.reason}</span>
    </p>
  );
}
