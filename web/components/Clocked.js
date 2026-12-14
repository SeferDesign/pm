'use client';

import { useClock } from './LocaleProvider.js';

/** "9:30 AM – 12:30 PM", in the reader's own clock format. */
export function Clocked({ from, to }) {
  const clock = useClock();
  return <>{clock(from)} – {clock(to)}</>;
}
