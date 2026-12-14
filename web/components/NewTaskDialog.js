'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Rocket, UserRound, UserRoundX, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels, today } from '../lib/format.js';
import { launch } from '../lib/launch.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import MarkdownField from './MarkdownField.js';

const remembered = 'pm.newTask';
const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);

function lastChoice() {
  try { return JSON.parse(window.localStorage.getItem(remembered)) || {}; } catch { return {}; }
}

/**
 * Makes a GitHub issue, ClickUp task or Linear issue from a client and project. Opened from a client or project page,
 * those are chosen for you (the project's, if you are on one); elsewhere it starts from the last pair you used. It is
 * assigned to you unless you say otherwise, and goes to the project's first destination unless you pick another.
 * "Create task & start agent" makes the task and starts an agent on it in one go, when the project has a repository folder to work in.
 * With a `parent` ({ id, title, source }) it makes a subtask of that task instead: it goes where the parent is (its project, and
 * its repository, list or team), so there is no client, project or place to choose.
 */
export default function NewTaskDialog({ client = null, project = null, parent = null, size = 'sm', variant = 'outline', label = parent ? 'Add subtask' : 'New Task', open: controlledOpen, onOpenChange }) {
  const router = useRouter();
  const fixedClient = client?.slug || null;
  const fixedProject = project?.id ?? null;
  // Opened from its own button, or by a parent that passes `open` (the search palette's New task line), without a button.
  const controlled = controlledOpen !== undefined;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlled ? controlledOpen : ownOpen;
  const setOpen = controlled ? onOpenChange : setOwnOpen;
  const [clients, setClients] = useState([]);
  const [projects, setProjects] = useState([]);
  const [clientSlug, setClientSlug] = useState('');
  const [projectId, setProjectId] = useState('');
  const [destinations, setDestinations] = useState(null);
  const [destination, setDestination] = useState('');
  const [assignees, setAssignees] = useState({});
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  // The editor keeps its own text; a new key empties it after a task is made.
  const [bodyKey, setBodyKey] = useState(0);
  const [assignToMe, setAssignToMe] = useState(true);
  const [dueDate, setDueDate] = useState('');
  // What happens when an agent finishes this task: they start as the project's settings and can be changed for this one.
  const [openPr, setOpenPr] = useState(false);
  const [autoMerge, setAutoMerge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  useEffect(() => {
    if (!open || parent) return undefined;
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
      const wantedProject = own?.id ?? (fixedClient && fixedClient !== last.client ? null : last.project);
      setProjectId(String(options.find((item) => item.id === wantedProject)?.id ?? (options.length === 1 ? options[0].id : '')));
      setProblem(null);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, parent, fixedClient, fixedProject]);

  const clientColor = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const chosenDestination = destinations?.find((item) => keyOf(item) === destination) || null;
  // Who "me" is where the task will be made: the account pm uses there.
  const meName = chosenDestination ? assignees[chosenDestination.source] : null;
  const dueDateAllowed = parent ? parent.source !== 'github' : destinations === null ? true : supportsDueDate(chosenDestination);

  // The boxes follow the chosen project's settings (a project's own pull request choice, else its client's).
  useEffect(() => {
    const chosen = projects.find((item) => String(item.id) === String(projectId));
    setOpenPr(Boolean(chosen && (chosen.auto_pr ?? chosen.client_auto_pr)));
    setAutoMerge(Boolean(chosen?.auto_merge));
  }, [projects, projectId]);

  const chosenProject = projects.find((item) => String(item.id) === String(projectId));
  const canStartAgent = Boolean(chosenProject?.repos?.length);

  const projectOptions = useMemo(() => projects.filter((item) => item.client_slug === clientSlug && connected(item)), [projects, clientSlug]);

  useEffect(() => {
    setDestinations(null);
    setDestination('');
    if (!open || !projectId || parent) return undefined;
    let live = true;
    apiFetch(`/projects/${projectId}/destinations`).then((found) => {
      if (!live) return;
      setDestinations(found.destinations);
      setAssignees(found.assignees || {});
      // Where tasks were last made for this project, if it is still one of the places.
      const rememberedKey = lastChoice().destinations?.[projectId];
      const kept = found.destinations.find((item) => keyOf(item) === rememberedKey) || found.destinations[0];
      setDestination(kept ? keyOf(kept) : '');
      if (found.problems?.length && !found.destinations.length) setProblem(found.problems[0]);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, parent, projectId]);

  function chooseClient(slug) {
    setClientSlug(slug);
    const options = projects.filter((item) => item.client_slug === slug && connected(item));
    setProjectId(options.length === 1 ? String(options[0].id) : '');
  }

  async function create(event) {
    event.preventDefault();
    const chosen = destinations?.find((item) => keyOf(item) === destination);
    // The button that submitted the form says whether an agent starts too.
    const startAgent = !parent && canStartAgent && event.nativeEvent?.submitter?.value === 'start';
    const repos = chosenProject?.repos;
    setBusy(true);
    setProblem(null);
    try {
      const made = await apiFetch('/tasks', { method: 'POST', body: parent
        ? { parent_id: parent.id, title, ...(body.trim() && { body }), assign_to_me: assignToMe, ...(dueDate && dueDateAllowed && { due_date: dueDate }) }
        : {
          project: Number(projectId), title, ...(body.trim() && { body }), assign_to_me: assignToMe, open_pr: openPr, auto_merge: autoMerge,
          ...(dueDate && supportsDueDate(chosen) && { due_date: dueDate }),
          ...(chosen && { destination: { source: chosen.source, kind: chosen.kind, id: chosen.id } })
        } });
      if (!parent) {
        try {
          window.localStorage.setItem(remembered, JSON.stringify({
            client: clientSlug, project: Number(projectId),
            destinations: { ...lastChoice().destinations, ...(chosen && { [projectId]: keyOf(chosen) }) }
          }));
        } catch { /* remembering is a convenience */ }
      }
      // Long enough to reach for the button.
      toast.success(made.message || 'Task created', { duration: 8000, action: { label: 'Open', onClick: () => router.push(`/tasks/${made.id}`) } });
      setOpen(false);
      setTitle('');
      setBody('');
      setBodyKey((key) => key + 1);
      setDueDate('');
      router.refresh();
      // The task is made either way: the launch reports its own result (and asks which folder, if the project has several).
      if (startAgent) launch({ taskId: made.id, repos });
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const cannotCreate = busy || !title.trim() || (!parent && (!projectId || (destinations !== null && !destination)));

  return (
    <>
      {controlled ? null : <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}><Plus aria-hidden="true" /> {label}</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>{parent ? 'New Subtask' : 'New Task'}</DialogTitle>
          <DialogDescription>{parent ? 'Created at the same source as the task, next to it, as its subtask.' : 'Created at GitHub, ClickUp or Linear, wherever the project follows its tasks.'}</DialogDescription>
          <form className="grid gap-3" onSubmit={create}>
            {parent ? (
              <p className="flex items-center gap-2 text-sm">
                <span className="form-label">Subtask of</span>
                <BrandIcon source={parent.source} title={sourceLabels[parent.source]} className="size-3.5" />
                <span className="min-w-0 truncate">{parent.title}</span>
              </p>
            ) : <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1 text-sm">
                <span className="form-label">Client</span>
                <RichSelect aria-label="Client" value={clientSlug} onValueChange={chooseClient} placeholder="Choose a client…"
                  options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
              </div>
              <div className="grid gap-1 text-sm">
                <span className="form-label">Project</span>
                <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} placeholder="Choose a project…" disabled={!clientSlug}
                  options={projectOptions.map((item) => ({ value: String(item.id), label: item.name, icon: <ColorDot color={clientColor[clientSlug]} /> }))} />
              </div>
            </div>
            {destinations && destinations.length > 1 ? (
              <div className="grid gap-1 text-sm">
                <span className="form-label">Create in</span>
                <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination}
                  options={destinations.map((item) => {
                    const { text, kind } = destinationParts(item);
                    return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
                  })} />
              </div>
            ) : destinations?.length === 1 ? (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <BrandIcon source={destinations[0].source} title={sourceLabels[destinations[0].source]} className="size-3.5" /> Created in {destinationParts(destinations[0]).text}
              </p>
            ) : null}
            </>}
            <label className="grid gap-1 text-sm">
              <span className="form-label">Title</span>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required maxLength={500} />
            </label>
            <div className="grid gap-1 text-sm">
              <span className="form-label">Description</span>
              <MarkdownField key={bodyKey} value={body} onChange={setBody} ariaLabel="Description" placeholder="What needs doing, and why?" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1 text-sm">
                <span className="form-label">Assign to</span>
                <RichSelect aria-label="Assign to" value={assignToMe ? 'me' : 'nobody'} onValueChange={(next) => setAssignToMe(next === 'me')}
                  options={[{ value: 'me', label: meName ? `Me (${meName})` : 'Me', icon: <UserRound /> }, { value: 'nobody', label: 'Nobody', icon: <UserRoundX /> }]} />
              </div>
              <label className="grid gap-1 text-sm">
                <span className="form-label">Due date <span className="font-normal text-muted-foreground">(optional)</span></span>
                <span className="flex gap-2">
                  <Input type="date" value={dueDateAllowed ? dueDate : ''} onChange={(event) => setDueDate(event.target.value)} disabled={!dueDateAllowed} aria-label="Due date" />
                  <Button type="button" variant="outline" onClick={() => setDueDate(today())} disabled={!dueDateAllowed || dueDate === today()}>Today</Button>
                </span>
                {!dueDateAllowed ? <span className="text-xs text-muted-foreground">GitHub issues have no due date.</span> : null}
              </label>
            </div>
            {parent ? null : <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" checked={openPr} onChange={(event) => setOpenPr(event.target.checked)} /> Open a pull request when done</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={autoMerge} onChange={(event) => setAutoMerge(event.target.checked)} /> Merge when done</label>
            </div>}
            {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
            {open && !parent && clients.length === 0 && !problem ? <p className="text-xs text-muted-foreground">Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.</p> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}><X aria-hidden="true" /> Cancel</Button>
              <Button type="submit" name="intent" value="create" disabled={cannotCreate}><Plus aria-hidden="true" /> {busy ? 'Creating…' : parent ? 'Create subtask' : 'Create task'}</Button>
              {parent ? null : (
                <Button type="submit" name="intent" value="start" variant="outline" disabled={cannotCreate || !canStartAgent}
                  title={canStartAgent ? 'Make the task and start an agent on it' : 'Set the project\'s repository folder first, so an agent has somewhere to work'}>
                  <Rocket aria-hidden="true" /> Create task &amp; start agent
                </Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
