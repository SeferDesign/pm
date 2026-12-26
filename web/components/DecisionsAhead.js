'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { apiFetch } from '../lib/client-api.js';
import { decisionQueue } from '../lib/decision.js';
import { recommendAhead } from '../lib/decision-recommendation.js';
import { today } from '../lib/format.js';

const everyMs = 60 * 1000;
let running = false;

async function look() {
  if (running) return;
  running = true;
  try {
    const attention = await apiFetch(`/attention?today=${today()}`);
    await recommendAhead(apiFetch, decisionQueue(attention.sections));
  } catch {
    // Nothing to say: a card asks for itself when it is opened.
  } finally {
    running = false;
  }
}

/**
 * Asks the AI about what Needs Me holds as soon as it is there (SDC-346): on opening pm, on moving between pages, when the sidebar's count
 * changes and once a minute. Draws nothing.
 */
export default function DecisionsAhead({ count }) {
  const pathname = usePathname();
  useEffect(() => { if (count) look(); }, [count, pathname]);
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') look(); }, everyMs);
    return () => clearInterval(timer);
  }, []);
  return null;
}
