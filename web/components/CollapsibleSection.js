'use client';

import { useEffect, useId, useState, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { useTaskDrop } from '../lib/drag.js';

const prefix = 'pm.collapsed.';

/** What this browser remembers: '1' folded, '0' open, nothing when the section is left as it starts. */
function read(id, fallback) {
  try {
    const saved = window.localStorage.getItem(prefix + id);
    return saved === null ? fallback : saved === '1';
  } catch { return fallback; }
}

function write(id, collapsed, fallback) {
  try {
    if (collapsed === fallback) window.localStorage.removeItem(prefix + id);
    else window.localStorage.setItem(prefix + id, collapsed ? '1' : '0');
  } catch { /* storage is off: it just does not remember */ }
}

/**
 * A list's subheading ("Overdue", "Today") that folds its list away: click the heading, or press Enter or Space on it.
 * `id` names it for this browser, which remembers whether it was folded. `note` (a count, a hint) stays visible when folded.
 * `level` is 'h2' for a page's sections, or 'h3' for one within another section. `defaultCollapsed` starts it folded until
 * the browser has been told otherwise. `action` is a control at the end of the heading, and `onDropTask` takes a task dragged onto it.
 */
export default function CollapsibleSection({ id, title, note, titleClassName, level = 'h2', className, defaultCollapsed = false, action = null, onDropTask = null, children }) {
  const drop = useTaskDrop(onDropTask);
  const body = useId();
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  // Only a lane the person opens fades in: on arrival the page's own entrance (`#content`) already does it.
  const [opened, setOpened] = useState(false);
  const own = useRef(null);
  useEffect(() => {
    setCollapsed(read(id, defaultCollapsed));
    // A link to something inside (`/#tonight`) opens it, whatever was remembered.
    const open = () => {
      const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
      if (target && own.current?.contains(target)) { setCollapsed(false); setTimeout(() => target.scrollIntoView({ block: 'nearest' })); }
    };
    // What a link names may only be drawn once it has been read.
    const later = setTimeout(open, 500);
    open();
    window.addEventListener('hashchange', open);
    return () => { clearTimeout(later); window.removeEventListener('hashchange', open); };
  }, [id, defaultCollapsed]);
  const toggle = () => {
    setCollapsed(!collapsed);
    setOpened(collapsed);
    write(id, !collapsed, defaultCollapsed);
  };
  const Heading = level;
  const small = level === 'h3';
  return (
    <section ref={own} {...drop} className={cn(small ? 'grid gap-2' : 'task-group', onDropTask && 'drop-target', className)}>
      <div className={small ? 'flex items-center gap-2' : 'task-group-head'}>
        <Heading className={cn('text-[0.78125rem] font-semibold text-muted-foreground', titleClassName)}>
          <button type="button" onClick={toggle} aria-expanded={!collapsed} aria-controls={body}
            className="group -mx-1 inline-flex items-center gap-1.5 rounded-md px-1 text-left hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            {title}
            <ChevronDown aria-hidden="true" className={cn('size-3.5 shrink-0 transition-transform motion-reduce:transition-none', collapsed && '-rotate-90')} />
          </button>
        </Heading>
        {note ? <span className={small ? 'text-sm font-normal text-muted-foreground' : 'section-note tabular-nums'}>{note}</span> : null}
        {action ? <span className="ml-auto flex items-center">{action}</span> : null}
      </div>
      <div id={body} className={cn(collapsed ? 'hidden' : 'grid', small ? 'gap-2' : 'task-group-body', opened && !collapsed && 'motion-fade')}>{children}</div>
    </section>
  );
}
