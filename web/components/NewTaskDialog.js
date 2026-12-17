'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, Plus, Rocket, Search, UserRound, UserRoundX, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { durationText, sourceLabels, today } from '../lib/format.js';
import { estimateSizes } from '../lib/task-facts.js';
import { launch, research } from '../lib/launch.js';
import { cn } from '../lib/utils.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import { Button } from './ui/button.js';
import { DropdownMenuItem } from './ui/dropdown-menu.js';
import AgentSplitButton from './AgentSplitButton.js';
import { suggestedAgentType } from '../lib/agent-types.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import MarkdownField, { PreviewToggle } from './MarkdownField.js';

const remembered = 'pm.newTask';
// A small field for the row of options: the dialog is as compact as Linear's.
const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);

function lastChoice() {
  try { return JSON.parse(window.localStorage.getItem(remembered)) || {}; } catch { return {}; }
}

/**
 * Makes a GitHub issue, ClickUp task or Linear issue from a client and project. Opened from a client or project page,
 * those are chosen for you (the project's, if you are on one); elsewhere it starts from the last pair you used. It is
 * assigned to you unless you say otherwise, and goes to the project's first destination unless you pick another.
 * "Create & Code" makes the task and starts a coding agent on it in one go (when the project has a repository folder to work in), "Create &
 * Research" has the AI look it up and comment the answer, and "Create" makes the task alone. The main button is the type last started on this
 * project (see lib/agent-types.js); the arrow at its end has the others.
 * With a `parent` ({ id, title, source }) it makes a subtask of that task instead: it goes where the parent is (its project, and
 * its repository, list or team), so there is no client, project or place to choose.
 * `initial` ({ title, body }) starts the title and description with a comment's text each time the dialog opens.
 */
export default function NewTaskDialog({ client = null, project = null, parent = null, initial = null, size = 'sm', variant = 'outline', label = parent ? 'Add subtask' : 'New Task', open: controlledOpen, onOpenChange }) {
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
  const [previewing, setPreviewing] = useState(false);
  const [assignToMe, setAssignToMe] = useState(true);
  const [dueDate, setDueDate] = useState('');
  // The size (XS to XL) as minutes: none unless chosen, and then the task has no estimate.
  const [estimate, setEstimate] = useState(null);
  // What happens when an agent finishes this task: they start as the project's settings and can be changed for this one.
  const [openPr, setOpenPr] = useState(false);
  const [autoMerge, setAutoMerge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  // The form is drawn invisible until its fields are in place (the client, project and place, the pull request boxes), so nothing is
  // seen filling in; a slow answer shows it anyway after a moment.
  const [loaded, setLoaded] = useState(false);
  const [waited, setWaited] = useState(false);

  // A task made from a comment starts with its text.
  useEffect(() => {
    if (!open || !initial) return;
    setTitle(initial.title || '');
    setBody(initial.body || '');
    setBodyKey((key) => key + 1);
  }, [open, initial]);

  useEffect(() => {
    if (!open) { setLoaded(false); setWaited(false); return undefined; }
    const timer = setTimeout(() => setWaited(true), 1200);
    return () => clearTimeout(timer);
  }, [open]);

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
      setLoaded(true);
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
  const canStartAgent = !parent && Boolean(chosenProject?.repos?.length);
  // What the main button does besides making the task: the type of agent last started on this project, or nothing (just "Create") where
  // there is no history and no folder for a coding agent.
  const lastType = chosenProject?.last_agent_type;
  const mainType = parent ? null : suggestedAgentType({ last: lastType, canCode: canStartAgent, canResearch: lastType === 'research' });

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

  // `type` says which agent starts too ('coding' or 'research'), or none (null): the main button's, or one from the menu.
  async function create(event, type) {
    event.preventDefault();
    const chosen = destinations?.find((item) => keyOf(item) === destination);
    const repos = chosenProject?.repos;
    setBusy(true);
    setProblem(null);
    try {
      const made = await apiFetch('/tasks', { method: 'POST', body: parent
        ? { parent_id: parent.id, title, ...(body.trim() && { body }), assign_to_me: assignToMe, ...(dueDate && dueDateAllowed && { due_date: dueDate }), ...(estimate && { estimate_minutes: estimate }) }
        : {
          project: Number(projectId), title, ...(body.trim() && { body }), assign_to_me: assignToMe, open_pr: openPr, auto_merge: autoMerge,
          ...(dueDate && supportsDueDate(chosen) && { due_date: dueDate }), ...(estimate && { estimate_minutes: estimate }),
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
      setPreviewing(false);
      setDueDate('');
      setEstimate(null);
      router.refresh();
      // The task is made either way: the launch reports its own result (and asks which folder, if the project has several).
      if (type === 'coding' && canStartAgent) launch({ taskId: made.id, repos });
      if (type === 'research' && !parent) research({ taskId: made.id });
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = parent ? true : waited || (loaded && (!projectId || destinations !== null));
  const cannotCreate = busy || !title.trim() || (!parent && (!projectId || (destinations !== null && !destination)));

  // ⌘↩ (Ctrl+↩) makes the task from anywhere in the form, the description included (where ↩ is a new line), as the main button does.
  const formRef = useRef(null);
  useEffect(() => {
    if (!open || cannotCreate) return undefined;
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      formRef.current?.requestSubmit();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, cannotCreate]);

  return (
    <>
      {controlled ? null : <Button type="button" variant={variant} size={size} onClick={() => setOpen(true)}><Plus aria-hidden="true" /> {label}</Button>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent draggable className="max-w-2xl gap-0 p-0">
          <DialogTitle className="sr-only">{parent ? 'New Subtask' : 'New Task'}</DialogTitle>
          <DialogDescription className="sr-only">{parent ? 'Created at the same source as the task, next to it, as its subtask.' : 'Created at GitHub, ClickUp or Linear, wherever the project follows its tasks.'}</DialogDescription>
          <form ref={formRef} className={cn('grid', !ready && 'pointer-events-none opacity-0')} onSubmit={(event) => create(event, mainType)}>
            <div className="grid gap-3 px-4 pb-3 pt-4">
              <div className="flex flex-wrap items-center gap-1.5 pr-6">
                {parent ? (
                  <p className="flex min-w-0 items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Subtask of</span>
                    <BrandIcon source={parent.source} title={sourceLabels[parent.source]} className="size-3.5" />
                    <span className="min-w-0 truncate">{parent.title}</span>
                  </p>
                ) : <>
                  <RichSelect aria-label="Client" value={clientSlug} onValueChange={chooseClient} placeholder="Client" className={chip}
                    options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
                  <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} placeholder="Project" disabled={!clientSlug} className={chip}
                    options={projectOptions.map((item) => ({ value: String(item.id), label: item.name, icon: <ColorDot color={clientColor[clientSlug]} /> }))} />
                  {destinations?.length ? (
                    // Rarely changed from here (it starts on where this project's tasks were last made): small grey text, no box until it is pointed at.
                    <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination} className={cn(chip, 'border-transparent bg-transparent text-muted-foreground shadow-none hover:border-input')}
                      options={destinations.map((item) => {
                        const { text, kind } = destinationParts(item);
                        return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
                      })} />
                  ) : null}
                </>}
              </div>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required maxLength={500} aria-label="Title" placeholder="Task title"
                className="h-auto border-0 px-1 py-0 text-lg font-medium shadow-none focus-visible:ring-0" />
              <MarkdownField key={bodyKey} value={body} onChange={setBody} ariaLabel="Description" placeholder="Add a description…" minHeight="8rem" compact preview={previewing} />
              {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
              {open && !parent && clients.length === 0 && !problem ? <p className="text-xs text-muted-foreground">Connect a project to GitHub, ClickUp or Linear first, and it will be listed here.</p> : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <RichSelect aria-label="Assign to" value={assignToMe ? 'me' : 'nobody'} onValueChange={(next) => setAssignToMe(next === 'me')} className={chip}
                  options={[{ value: 'me', label: meName ? `Me (${meName})` : 'Me', icon: <UserRound /> }, { value: 'nobody', label: 'Nobody', icon: <UserRoundX /> }]} />
                <span className="flex items-center gap-1">
                  <input type="date" value={dueDateAllowed ? dueDate : ''} onChange={(event) => setDueDate(event.target.value)} disabled={!dueDateAllowed} aria-label="Due date"
                    title={dueDateAllowed ? undefined : 'GitHub issues have no due date.'} className={cn(chip, 'rounded-md border border-input bg-background disabled:cursor-not-allowed disabled:opacity-50')} />
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => setDueDate(today())} disabled={!dueDateAllowed || dueDate === today()}>Today</Button>
                </span>
                {/* One small chip, "Estimate" until a size is chosen: the sizes stay in its menu. */}
                <RichSelect aria-label="Estimate" placeholder="Estimate" value={estimateSizes.find((item) => item.minutes === estimate)?.size ?? ''} onValueChange={(size) => setEstimate(estimateSizes.find((item) => item.size === size)?.minutes ?? null)} className={chip}
                  options={[...estimateSizes.map((item) => ({ value: item.size, label: item.size, description: durationText(item.minutes), icon: <Clock /> })), ...(estimate ? [{ value: 'none', label: 'No estimate', icon: <X /> }] : [])]} />
                {parent ? null : <>
                  <label className="flex items-center gap-1.5 px-1 text-xs" title="Open a pull request when an agent finishes this task. It starts as the project's setting."><input type="checkbox" checked={openPr} onChange={(event) => setOpenPr(event.target.checked)} /> Open a PR</label>
                  <label className="flex items-center gap-1.5 px-1 text-xs" title="Merge when an agent finishes this task. It starts as the project's setting."><input type="checkbox" checked={autoMerge} onChange={(event) => setAutoMerge(event.target.checked)} /> Merge</label>
                </>}
                <PreviewToggle preview={previewing} onChange={setPreviewing} className="ml-auto" />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}><X aria-hidden="true" /> Cancel</Button>
              {!parent ? (
                <AgentSplitButton submit disabled={cannotCreate} className="" menuLabel="More ways to create"
                  label={busy ? 'Creating…' : mainType === 'coding' ? 'Create & Code' : mainType === 'research' ? 'Create & Research' : 'Create'}
                  icon={mainType === 'coding' ? <Rocket aria-hidden="true" /> : mainType === 'research' ? <Search aria-hidden="true" /> : <Plus aria-hidden="true" />}
                  title={mainType === 'coding' ? 'Make the task and start a coding agent on it' : mainType === 'research' ? 'Make the task and have the AI research it' : 'Make the task'}
                  groups={[[
                    mainType !== 'coding' && canStartAgent ? <DropdownMenuItem key="code" onSelect={(event) => create(event, 'coding')}><Rocket aria-hidden="true" /> Create &amp; Code <span className="ml-3 text-xs text-muted-foreground">An agent in a worktree</span></DropdownMenuItem> : null,
                    mainType !== 'research' ? <DropdownMenuItem key="research" onSelect={(event) => create(event, 'research')}><Search aria-hidden="true" /> Create &amp; Research <span className="ml-3 text-xs text-muted-foreground">The AI looks it up</span></DropdownMenuItem> : null,
                    mainType ? <DropdownMenuItem key="plain" onSelect={(event) => create(event, null)}><Plus aria-hidden="true" /> Create <span className="ml-3 text-xs text-muted-foreground">No agent</span></DropdownMenuItem> : null
                  ]]} />
              ) : (
                <Button type="submit" size="sm" disabled={cannotCreate}><Plus aria-hidden="true" /> {busy ? 'Creating…' : 'Create subtask'}</Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
