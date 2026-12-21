'use client';

import { useEffect, useMemo, useState } from 'react';
import { CircleOff, FolderKanban, Users } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import BrandIcon from './BrandIcon.js';
import { ColorDot, RichSelect } from '@seferdesign/ui';

/** The value the picker uses for a note's tie: none, client:<slug>, project:<id> or task:<id>. */
export const tieValue = (note) => (note.task ? `task:${note.task.id}` : note.project ? `project:${note.project.id}` : note.client ? `client:${note.client.slug}` : 'none');

/** The body that ties a note to a picker value (all three keys, so the API clears the others). */
export function tieBody(value) {
  const [kind, ref] = value.split(':');
  const body = { client: null, project: null, task: null };
  if (kind === 'client') body.client = ref;
  if (kind === 'project' || kind === 'task') body[kind] = Number(ref);
  return body;
}

/**
 * What a note is tied to: nothing, a client, a project, or (when it already is) its task. Tying a note to a task is done
 * from the task's page, so tasks other than its own are not offered here.
 */
export default function NoteTiePicker({ note, onChange, disabled = false }) {
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);

  useEffect(() => {
    let live = true;
    Promise.all([apiFetch('/clients'), apiFetch('/projects')]).then(([clientList, projectList]) => {
      if (live) { setClients(clientList); setProjects(projectList.filter((item) => item.status !== 'done')); }
    }).catch(() => {});
    return () => { live = false; };
  }, []);

  const options = useMemo(() => {
    const colorOf = Object.fromEntries(clients.map((item) => [item.slug, item.color]));
    // The note's own client or project is offered at once, so the picker names it before the lists arrive.
    const own = note.project ? { value: `project:${note.project.id}`, label: `${note.client?.name ? `${note.client.name} · ` : ''}${note.project.name}`, description: 'project', icon: <FolderKanban className="size-4" /> }
      : note.client ? { value: `client:${note.client.slug}`, label: note.client.name, description: 'client', icon: <Users className="size-4" /> } : null;
    const listed = [
      { value: 'none', label: 'Standalone', description: 'no client', icon: <CircleOff className="size-4 text-muted-foreground" /> },
      ...(note.task ? [{ value: `task:${note.task.id}`, label: `${note.task.external_id} ${note.task.title}`, description: 'task', icon: <BrandIcon source={note.task.source} className="size-4" /> }] : []),
      ...clients.map((item) => ({ value: `client:${item.slug}`, label: item.name, description: 'client', icon: <Users className="size-4" style={item.color ? { color: item.color } : undefined} /> })),
      ...projects.map((item) => ({ value: `project:${item.id}`, label: `${item.client_name} · ${item.name}`, description: 'project', icon: colorOf[item.client_slug] ? <ColorDot color={colorOf[item.client_slug]} /> : <FolderKanban className="size-4" /> }))
    ];
    return own && !note.task && !listed.some((option) => option.value === own.value) ? [listed[0], own, ...listed.slice(1)] : listed;
  }, [clients, projects, note.task, note.project, note.client]);

  return <RichSelect aria-label="Tied to" value={tieValue(note)} onValueChange={onChange} options={options} disabled={disabled} className="max-w-md" />;
}
