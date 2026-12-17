'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** How long a row takes to fold away (`.task-row[data-leaving]` in globals.css), and a little after, before it is let go. */
export const LEAVE_MS = 260;

// The tasks the person just acted on, by id and when. A list only folds a row away if it was one of these: a list that changes because
// the page, a filter or someone else's change replaced it swaps as before.
const acted = new Map();

/** Says that these tasks were just changed here, so that if the list they are in drops them, they fold away instead of vanishing. */
export function markActed(ids) {
  const now = Date.now();
  for (const [id, at] of acted) if (now - at > 30000) acted.delete(id);
  for (const id of ids) acted.set(id, now);
}

const wasActed = (id) => acted.has(id);

/**
 * A list of `items` that lets the ones the person just acted on (see `markActed`) fall out slowly. When the server's next answer drops one,
 * it stays in its place for the length of the animation, flagged `leaving`, and goes after it. Returns `[{ item, leaving }]`. `key(item)` is
 * what identifies an item, and `tasks(item)` the task ids whose change would explain its going (a task's own id by default).
 */
export function useLeaving(items, { key = (item) => item.id, tasks = (item) => [key(item)] } = {}) {
  const [held, setHeld] = useState({ items, gone: [] });
  if (held.items !== items) {
    const present = new Set(items.map(key));
    // What was folding away stays so until its time is up, unless it came back.
    const gone = held.gone.filter((entry) => !present.has(entry.key));
    held.items.forEach((item, index) => {
      const id = key(item);
      if (!present.has(id) && !gone.some((entry) => entry.key === id) && tasks(item).some(wasActed)) gone.push({ key: id, item, index });
    });
    setHeld({ items, gone });
  }
  useEffect(() => {
    if (!held.gone.length) return undefined;
    const timer = setTimeout(() => setHeld((current) => ({ ...current, gone: [] })), LEAVE_MS + 40);
    return () => clearTimeout(timer);
  }, [held.gone]);

  const rows = items.map((item) => ({ item, leaving: false }));
  if (held.items === items) {
    for (const entry of [...held.gone].sort((left, right) => left.index - right.index)) rows.splice(Math.min(entry.index, rows.length), 0, { item: entry.item, leaving: true });
  }
  return rows;
}

/**
 * A ref for the element that folds away while `leaving`: it pins its height, then lets it go to nothing, and the CSS (`[data-leaving]`)
 * fades it and takes its padding with it, so what is below moves up smoothly instead of jumping.
 */
export function useFold(leaving) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!leaving || !element) return;
    element.style.height = `${element.offsetHeight}px`;
    element.getBoundingClientRect();
    element.style.height = '0px';
  }, [leaving]);
  return ref;
}

/** A block that folds away while `leaving`, for a row made of more than a task row (Today's combined view). */
export function Fold({ leaving, className, children }) {
  const ref = useFold(leaving);
  return <div ref={ref} className={className} data-leaving={leaving || undefined} aria-hidden={leaving || undefined}>{children}</div>;
}
