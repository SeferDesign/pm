'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Textarea } from './ui/textarea.js';

const remembered = 'pm.newTask';
const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);
const keyOf = (destination) => `${destination.source}:${destination.kind}:${destination.id}`;

function lastChoice() {
  try { return JSON.parse(window.localStorage.getItem(remembered)) || {}; } catch { return {}; }
}

/**
 * Makes a GitHub issue, ClickUp task or Linear issue from a client and project. Opened from a client or project page,
 * those are chosen for you (the project's, if you are on one); elsewhere it starts from the last pair you used. It is
 * assigned to you unless you say otherwise, and goes to the project's first destination unless you pick another.
 */
export default function NewTaskDialog({ client = null, project = null, size = 'sm', variant = 'outline', label = 'New task' }) {
  const router = useRouter();
  const fixedClient = client?.slug || null;
  const fixedProject = project?.id ?? null;
  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [clientSlug, setClientSlug] = useState('');
  const [projectId, setProjectId] = useState('');
  const [destinations, setDestinations] = useState(null);
  const [destination, setDestination] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [assignToMe, setAssignToMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    Promise.all([apiFetch('/clients'), apiFetch('/projects')]).then(([clientList, projectList]) => {
      if (!live) return;
      const usable = projectList.filter(connected);
      setClients(clientList.filter((item) => usable.some((candidate) => candidate.client_slug === item.slug)));
      setProjects(projectList);
      const last = lastChoice();
      const own = fixedProject ? projectList.find((item) => item.id === fixedProject) : null;
      const wantedClient = own?.client_slug || fixedClient || last.client;
      const picked = usable.some((item) => item.client_slug === wantedClient) ? wantedClient : '';
      setClientSlug(picked);
      const options = usable.filter((item) => item.client_slug === picked);
      const wantedProject = own?.id ?? (fixedClient ? null : last.project);
      setProjectId(String(options.find((item) => item.id === wantedProject)?.id ?? (options.length === 1 ? options[0].id : '')));
      setProblem(null);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, fixedClient, fixedProject]);

  const projectOptions = useMemo(() => projects.filter((item) => item.client_slug === clientSlug && connected(item)), [projects, clientSlug]);

  useEffect(() => {
    setDestinations(null);
    setDestination('');
    if (!open || !projectId) return undefined;
    let live = true;
    apiFetch(`/projects/${projectId}/destinations`).then((found) => {
      if (!live) return;
      setDestinations(found.destinations);
      setDestination(found.destinations[0] ? keyOf(found.destinations[0]) : '');
      if (found.problems?.length && !found.destinations.length) setProblem(found.problems[0]);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, projectId]);

  function chooseClient(slug) {
    setClientSlug(slug);
    const options = projects.filter((item) => item.client_slug === slug && connected(item));
    setProjectId(options.length === 1 ? String(options[0].id) : '');
  }

  async function create(event) {
    event.preventDefault();
    const chosen = destinations?.find((item) => keyOf(item) === destination);
    setBusy(true);
    setProblem(null);
    try {
      const made = await apiFetch('/tasks', { method: 'POST', body: {
        project: Number(projectId), title, ...(body.trim() && { body }), assign_to_me: assignToMe,
        ...(chosen && { destination: { source: chosen.source, kind: chosen.kind, id: chosen.id } })
      } });
      try { window.localStorage.setItem(remembered, JSON.stringify({ client: clientSlug, project: Number(projectId) })); } catch { /* remembering is a convenience */ }
      toast.success(made.message || 'Task created', { action: { label: 'Open', onClick: () => router.push(`/tasks/${made.id}`) } });
      setOpen(false);
      setTitle('');
      setBody('');
      router.refresh();
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}><Plus aria-hidden="true" /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>New task</DialogTitle>
          <DialogDescription>Created at GitHub, ClickUp or Linear, wherever the project follows its tasks.</DialogDescription>
          <form className="grid gap-3" onSubmit={create}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span className="form-label">Client</span>
                <select className="form-select" value={clientSlug} onChange={(event) => chooseClient(event.target.value)} aria-label="Client">
                  <option value="">Choose a client…</option>
                  {clients.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                <span className="form-label">Project</span>
                <select className="form-select" value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={!clientSlug} aria-label="Project">
                  <option value="">Choose a project…</option>
                  {projectOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
            </div>
            {destinations && destinations.length > 1 ? (
              <label className="grid gap-1 text-sm">
                <span className="form-label">Create in</span>
                <select className="form-select" value={destination} onChange={(event) => setDestination(event.target.value)} aria-label="Create in">
                  {destinations.map((item) => <option key={keyOf(item)} value={keyOf(item)}>{item.label}</option>)}
                </select>
              </label>
            ) : destinations?.length === 1 ? <p className="text-xs text-muted-foreground">Created in {destinations[0].label.replace(' · ', ': ')}</p> : null}
            <label className="grid gap-1 text-sm">
              <span className="form-label">Title</span>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required maxLength={500} />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="form-label">Description <span className="font-normal text-muted-foreground">(optional, Markdown)</span></span>
              <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={6} />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="form-label">Assign to</span>
              <select className="form-select" value={assignToMe ? 'me' : 'nobody'} onChange={(event) => setAssignToMe(event.target.value === 'me')} aria-label="Assign to">
                <option value="me">Me</option>
                <option value="nobody">Nobody</option>
              </select>
            </label>
            {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
            {open && clients.length === 0 && !problem ? <p className="text-xs text-muted-foreground">Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={busy || !title.trim() || !projectId || (destinations !== null && !destination)}>{busy ? 'Creating…' : 'Create task'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
