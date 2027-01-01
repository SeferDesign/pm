'use client';

import { useEffect, useState } from 'react';
import { ChartGantt, List } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { viewCookie } from '../lib/today-view.js';

const views = [['list', 'List', List], ['timeline', 'Timeline', ChartGantt]];

/** Today's two views, both already drawn, so flipping is instant: the switch, or V. The browser remembers which. */
export default function TodayViews({ initial = 'list', list, timeline }) {
  const [view, setView] = useState(initial);
  const show = (next) => {
    setView(next);
    document.cookie = `${viewCookie}=${next}; path=/; max-age=31536000; samesite=lax`;
  };
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'v' || event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      event.preventDefault();
      show(view === 'list' ? 'timeline' : 'list');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view]);
  return (
    <>
      <div className="inline-flex w-fit justify-self-start self-start rounded-md border border-border p-0.5" role="group" aria-label="View">
        {views.map(([key, label, Icon]) => (
          <button key={key} type="button" aria-pressed={view === key} aria-keyshortcuts="v" onClick={() => show(key)}
            className={cn('flex items-center gap-1.5 rounded px-3 py-1 text-sm', view === key ? 'bg-accent font-medium' : 'text-muted-foreground hover:text-foreground')}>
            <Icon className="size-3.5" aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      {view === 'list' ? list : timeline}
    </>
  );
}
