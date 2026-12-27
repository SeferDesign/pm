'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** The width of the page's content, in pixels, from which the list and the note sit side by side. */
const WIDE = 800;

const useBrowserLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Notes, wide: `list` at the left and the note (`children`) beside it. Narrower, it is one of them: the note where one was `opened`,
 * else the list. The note is only drawn where it shows, so an editor nobody sees is never running.
 */
export default function NotesColumns({ list, opened = false, children }) {
  const box = useRef(null);
  const [wide, setWide] = useState(null);
  useBrowserLayoutEffect(() => {
    const element = box.current;
    const measure = () => setWide(element.getBoundingClientRect().width >= WIDE);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  return (
    <div ref={box} data-wide={wide || undefined} className={wide ? 'group/notes grid min-h-[calc(100dvh-4rem)] grid-cols-[18.75rem_minmax(0,1fr)] gap-6' : 'grid grid-cols-[minmax(0,1fr)] gap-4'}>
      {wide || !opened ? <div key="list" className={wide ? 'flex min-w-0 flex-col gap-3 border-r border-border pr-4' : 'flex min-w-0 flex-col gap-4'}>{list}</div> : null}
      {wide || opened ? <div key="note" className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3">{children}</div> : null}
    </div>
  );
}
