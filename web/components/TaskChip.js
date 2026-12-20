'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Circle, CircleCheck, CircleDot, CircleX, FolderKanban, NotebookPen, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { looksLikeSourceLink, pmLink } from '../lib/task-links.js';
import { clientColor, shownState, sourceLabels } from '../lib/format.js';
import BrandIcon from './BrandIcon.js';

const states = {
  open: { Icon: Circle, color: 'text-muted-foreground', label: 'Open' },
  active: { Icon: CircleDot, color: 'text-info', label: 'In progress' },
  done: { Icon: CircleCheck, color: 'text-success', label: 'Done' },
  dropped: { Icon: CircleX, color: 'text-muted-foreground', label: 'Not planned' }
};

// A note can name the same task many times, and the preview is redrawn as you type: ask once, and again after half a minute.
const cache = new Map();
const keepFor = 30_000;

// What a chip shows of what it links to, by the page it is: a task's state and title, a client's name in its colour, a project's name.
const shown = {
  task: (data) => ({ kind: 'task', title: data.title, state: shownState(data), source: data.source }),
  client: (data) => ({ kind: 'client', title: data.name, color: clientColor(data) }),
  project: (data) => ({ kind: 'project', title: data.name, detail: data.client_name }),
  note: (data) => ({ kind: 'note', title: data.title })
};

function readChip(path, kind) {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < keepFor) return hit.task;
  const task = apiFetch(path).then(shown[kind], () => null);
  cache.set(path, { at: Date.now(), task });
  return task;
}

const pages = {
  task: (ref) => ({ path: `/tasks/${ref}`, href: `/tasks/${ref}`, placeholder: `Task ${ref}` }),
  client: (ref) => ({ path: `/clients/${encodeURIComponent(ref)}?brief=true`, href: `/clients/${encodeURIComponent(ref)}`, placeholder: ref }),
  project: (ref) => ({ path: `/projects/${ref}?brief=true`, href: `/projects/${ref}`, placeholder: `Project ${ref}` }),
  note: (ref) => ({ path: `/notes/pm/${ref}`, href: `/notes/${ref}`, placeholder: `Note ${ref}` })
};

/**
 * A link in a note as a chip: for a pm task, the task's state as a circle and its title; for a client, its name with its colour;
 * for a project, its name. The whole chip is a link to the page in pm. An issue at its source (`href`, found by its address)
 * opens where the link went and shows its source's mark. Until it is read the chip shows "Task 51" (or "Loading…" for a source
 * link); something that can't be read (deleted, not yours, not one pm holds) stays the plain link it was.
 */
function TaskChip({ link, href, anchor }) {
  const [task, setTask] = useState(undefined);
  const kind = link ? link.kind : 'task';
  const page = link ? pages[kind](link.ref) : { path: `/tasks/lookup?url=${encodeURIComponent(href)}`, placeholder: 'Loading…' };
  useEffect(() => {
    let current = true;
    Promise.resolve(readChip(page.path, kind)).then((found) => { if (current) setTask(found); });
    return () => { current = false; };
  }, [page.path, kind]);

  if (task === null) return anchor;
  const { Icon, color, label } = states[task?.state] || states.open;
  const mark = !task && kind !== 'task' && kind !== 'note' ? <Circle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    : kind === 'client' ? <Users className="size-3.5 shrink-0" style={{ color: task?.color }} aria-label="Client" />
    : kind === 'project' ? <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" aria-label="Project" />
    : kind === 'note' ? <NotebookPen className="size-3.5 shrink-0 text-muted-foreground" aria-label="Note" />
    : <Icon className={`size-3.5 shrink-0 ${task ? color : 'text-muted-foreground'}`} aria-label={task ? label : undefined} aria-hidden={task ? undefined : 'true'} />;
  const inside = (
    <>
      {mark}
      <span className="task-chip-title">{task ? task.title : page.placeholder}</span>
      {link || !task ? null : <BrandIcon source={task.source} className="size-3 opacity-70" title={sourceLabels[task.source] || task.source} />}
    </>
  );
  const title = !task ? undefined : kind === 'task' ? `${task.title} (${label})` : kind === 'project' && task.detail ? `${task.title} · ${task.detail}` : task.title;
  return link
    ? <Link href={page.href} className="task-chip" title={title}>{inside}</Link>
    : <a href={href} target="_blank" rel="noopener noreferrer" className="task-chip" title={title}>{inside}</a>;
}

// The other addresses pm is known by (the server's own, and PM_WEB_URLS), read once.
let knownAddresses;
const readAddresses = () => (knownAddresses ||= apiFetch('/session').then((session) => session.web_urls || [], () => []));

/**
 * A link in a note: a chip when it is a pasted link to a pm task, client or project, or to an issue pm holds from its source, as it was written otherwise. pm's own address is only known in the
 * browser (and the others from the server), so the first draw (on the server too) is the plain `anchor` and the chip replaces it
 * once they are known.
 */
export function PmTaskLink({ href, anchor }) {
  const [origins, setOrigins] = useState(null);
  useEffect(() => {
    let current = true;
    setOrigins([window.location.origin]);
    readAddresses().then((others) => { if (current) setOrigins([window.location.origin, ...others]); });
    return () => { current = false; };
  }, []);
  // Only the address counts: another system may rewrite a link's words (Linear turns them into the issue's name).
  const link = origins ? pmLink(href, origins) : null;
  if (link) return <TaskChip link={link} anchor={anchor} />;
  return looksLikeSourceLink(href) ? <TaskChip href={href} anchor={anchor} /> : anchor;
}
