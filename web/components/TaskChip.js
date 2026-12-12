'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Circle, CircleCheck, CircleDot, CircleX } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { isBareLink, taskLinkId } from '../lib/task-links.js';

const states = {
  open: { Icon: Circle, color: 'text-muted-foreground', label: 'Open' },
  active: { Icon: CircleDot, color: 'text-info', label: 'In progress' },
  done: { Icon: CircleCheck, color: 'text-success', label: 'Done' },
  dropped: { Icon: CircleX, color: 'text-muted-foreground', label: 'Dropped' }
};

// A note can name the same task many times, and the preview is redrawn as you type: ask once, and again after half a minute.
const cache = new Map();
const keepFor = 30_000;

function readTask(id) {
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < keepFor) return hit.task;
  const task = apiFetch(`/tasks/${id}`).then(({ title, state }) => ({ title, state }), () => null);
  cache.set(id, { at: Date.now(), task });
  return task;
}

/**
 * A link to a pm task in a note, as a chip: the task's state as a circle and its title, the whole chip a link to the task's page.
 * Until the task is read it shows "Task 51"; a task that can't be read (deleted, or not yours) stays the plain link it was.
 */
function TaskChip({ id, anchor }) {
  const [task, setTask] = useState(undefined);
  useEffect(() => {
    let current = true;
    Promise.resolve(readTask(id)).then((found) => { if (current) setTask(found); });
    return () => { current = false; };
  }, [id]);

  if (task === null) return anchor;
  const { Icon, color, label } = states[task?.state] || states.open;
  return (
    <Link href={`/tasks/${id}`} className="task-chip" title={task ? `${task.title} (${label})` : undefined}>
      <Icon className={`size-3.5 shrink-0 ${task ? color : 'text-muted-foreground'}`} aria-label={task ? label : undefined} aria-hidden={task ? undefined : 'true'} />
      <span className="task-chip-title">{task ? task.title : `Task ${id}`}</span>
    </Link>
  );
}

// The other addresses pm is known by (the server's own, and PM_WEB_URLS), read once.
let knownAddresses;
const readAddresses = () => (knownAddresses ||= apiFetch('/session').then((session) => session.web_urls || [], () => []));

/**
 * A link in a note: a chip when it is a pasted link to a pm task, as it was written otherwise. pm's own address is only known in the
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
  const id = origins && isBareLink(shown, href) ? taskLinkId(href, origins) : null;
  return id ? <TaskChip id={id} anchor={anchor} /> : anchor;
}
