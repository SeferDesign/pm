'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Circle, CircleCheck, CircleDot, CircleX } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { isBareLink, looksLikeSourceLink, taskLinkId } from '../lib/task-links.js';
import { sourceLabels } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';

const states = {
  open: { Icon: Circle, color: 'text-muted-foreground', label: 'Open' },
  active: { Icon: CircleDot, color: 'text-info', label: 'In progress' },
  done: { Icon: CircleCheck, color: 'text-success', label: 'Done' },
  dropped: { Icon: CircleX, color: 'text-muted-foreground', label: 'Dropped' }
};

// A note can name the same task many times, and the preview is redrawn as you type: ask once, and again after half a minute.
const cache = new Map();
const keepFor = 30_000;

function readTask(path) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < keepFor) return hit.task;
  const task = apiFetch(path).then(({ title, state, source }) => ({ title, state, source }), () => null);
  cache.set(path, { at: Date.now(), task });
  return task;
}

/**
 * A link to a task in a note, as a chip: the task's state as a circle and its title, the whole chip a link. A pm task (`id`) opens
 * its page in pm; an issue at its source (`href`, found by its address) opens where the link went, and shows its source's mark.
 * Until the task is read it shows "Task 51" (or "Loading…" for a source link); a task that can't be read (deleted, not yours, not
 * one pm holds) stays the plain link it was.
 */
function TaskChip({ id, href, anchor }) {
  const [task, setTask] = useState(undefined);
  const path = id ? `/tasks/${id}` : `/tasks/lookup?url=${encodeURIComponent(href)}`;
  useEffect(() => {
    let current = true;
    Promise.resolve(readTask(path)).then((found) => { if (current) setTask(found); });
    return () => { current = false; };
  }, [path]);

  if (task === null) return anchor;
  const { Icon, color, label } = states[task?.state] || states.open;
  const inside = (
    <>
      <Icon className={`size-3.5 shrink-0 ${task ? color : 'text-muted-foreground'}`} aria-label={task ? label : undefined} aria-hidden={task ? undefined : 'true'} />
      <span className="task-chip-title">{task ? task.title : id ? `Task ${id}` : 'Loading…'}</span>
      {id || !task ? null : <BrandIcon source={task.source} className="size-3 opacity-70" title={sourceLabels[task.source] || task.source} />}
    </>
  );
  const title = task ? `${task.title} (${label})` : undefined;
  return id
    ? <Link href={`/tasks/${id}`} className="task-chip" title={title}>{inside}</Link>
    : <a href={href} target="_blank" rel="noopener noreferrer" className="task-chip" title={title}>{inside}</a>;
}

// The other addresses pm is known by (the server's own, and PM_WEB_URLS), read once.
let knownAddresses;
const readAddresses = () => (knownAddresses ||= apiFetch('/session').then((session) => session.web_urls || [], () => []));

/**
 * A link in a note: a chip when it is a pasted link to a pm task or to an issue pm holds from its source, as it was written otherwise. pm's own address is only known in the
 * browser (and the others from the server), so the first draw (on the server too) is the plain `anchor` and the chip replaces it
 * once they are known.
 */
export function PmTaskLink({ href, anchor, children }) {
  const [origins, setOrigins] = useState(null);
  useEffect(() => {
    let current = true;
    setOrigins([window.location.origin]);
    readAddresses().then((others) => { if (current) setOrigins([window.location.origin, ...others]); });
    return () => { current = false; };
  }, []);
  const shown = (Array.isArray(children) ? children : [children]).map((child) => (typeof child === 'string' ? child : null)).join('');
  const bare = isBareLink(shown, href);
  const id = origins && bare ? taskLinkId(href, origins) : null;
  if (id) return <TaskChip id={id} anchor={anchor} />;
  return bare && looksLikeSourceLink(href) ? <TaskChip href={href} anchor={anchor} /> : anchor;
}
