'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, Clock, Flag, ListPlus, Palette, Plus, Rocket, Search, UserRound, UserRoundX } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { durationText, sourceLabels, today } from '../lib/format.js';
import { estimateSizes, priorityChoices } from '../lib/task-facts.js';
import { design, launch, research } from '../lib/launch.js';
import { cn } from '../lib/utils.js';
import BrandIcon from './BrandIcon.js';
import { ColorDot, DropdownMenuItem, RichSelect, Button, Kbd, Input, Dialog, DialogContent, DialogDescription, DialogTitle } from '@seferdesign/ui';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import AgentSplitButton from './AgentSplitButton.js';
import { AgentSchedule, RepeatSelect, ShowSelect } from './ScheduleFields.js';
import { zone } from '../lib/repeat.js';
import { PriorityMark } from './PriorityMenu.js';
import { suggestedAgentType } from '../lib/agent-types.js';
import MarkdownField from './MarkdownField.js';
import { clearDraft, readDraft, saveDraft } from '../lib/task-draft.js';

const remembered = 'pm.newTask';
// A small field for the row of options: the dialog is as compact as Linear's.
const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
/** A "When done" checkbox and its label: smaller than the properties beside them. */
const option = 'flex items-center gap-1 px-0.5 text-[11px]';

const dayLabel = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function lastChoice() {
  try { return JSON.parse(window.localStorage.getItem(remembered)) || {}; } catch { return {}; }
}

/** The client and project of what is on screen, where a button has not said: a client's or project's page, an open task, or Tasks filtered to one. */
async function lookingAt() {
  const { pathname, search } = window.location;
  const id = (pattern) => pathname.match(pattern)?.[1];
  if (id(/^\/projects\/(\d+)$/)) return { project: Number(id(/^\/projects\/(\d+)$/)) };
  if (id(/^\/clients\/(?!new$)([^/]+)$/)) return { client: id(/^\/clients\/([^/]+)$/) };
  if (id(/^\/tasks\/(\d+)$/)) {
    const task = await apiFetch(`/tasks/${id(/^\/tasks\/(\d+)$/)}`).catch(() => null);
    return task?.project_id ? { project: task.project_id } : task?.client_slug ? { client: task.client_slug } : {};
  }
  if (pathname !== '/tasks') return {};
  const params = new URLSearchParams(search);
  return { client: params.get('client') || undefined, project: Number(params.get('project')) || undefined };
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
 * `initial` ({ title, body }) starts the title and description with a comment's text each time the dialog opens. From an email (SDC-255) it also has the
 * client it is probably for (`client`, a slug, with `hint` saying why) and `alternatives` ([{ slug, name, reason }]) to pick instead; `onCreated(task)` runs once the task is made.
 * A form closed without making the task is remembered (SDC-251, lib/task-draft.js): the next plain New task opens with the title, description
 * and options as they were left, unless it was closed with the Cancel button, which throws it away. A form started from a comment's text, and a subtask's, start from scratch and leave the draft alone.
 * `due` starts it due that day. ⇧⌘↩ makes the task and keeps the form open for the next one; ⌥D and ⌥P open the due date and priority.
 */
export default function NewTaskDialog({ icon = false, client = null, project = null, parent = null, initial = null, due = null, onCreated, size = 'sm', variant = 'outline', className, label = parent ? 'Add subtask' : 'New task', open: controlledOpen, onOpenChange }) {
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
  // The size (XS to XL) as minutes: none unless chosen, and then the task has no estimate.
  const [estimate, setEstimate] = useState(null);
  // urgent, high, medium, low or 'none': set once the task is made, in pm or at the source (ClickUp and Linear).
  const [priority, setPriority] = useState('none');
  // What happens when an agent finishes this task: they start as the project's settings and can be changed for this one.
  const [openPr, setOpenPr] = useState(false);
  const [autoMerge, setAutoMerge] = useState(false);
  const [aiReview, setAiReview] = useState(false);
  // A repeat (tasks made in pm), when a task of the series shows, and the agent to start when it is due.
  const [repeat, setRepeat] = useState(null);
  const [showDays, setShowDays] = useState(0);
  const [agent, setAgent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  // The form is drawn invisible until its fields are in place (the client, project and place, the pull request boxes), so nothing is
  // seen filling in; a slow answer shows it anyway after a moment.
  const [loaded, setLoaded] = useState(false);
  const [waited, setWaited] = useState(false);

  // What the abandoned form had besides its text, kept until the fields it belongs to are in place: the client and project (read when the
  // projects load), the place and the pull request boxes (read when the project's own are).
  const formRef = useRef(null);
  const draftRef = useRef(null);
  const draftPlace = useRef(null);
  const draftBoxes = useRef(null);
  // A plain New task opens with the form abandoned last time, if there is one; one made from a comment starts with its text.
  useEffect(() => {
    draftRef.current = null;
    draftPlace.current = null;
    draftBoxes.current = null;
    if (!open) return;
    if (initial) {
      setTitle(initial.title || '');
      setBody(initial.body || '');
      setBodyKey((key) => key + 1);
      return;
    }
    if (parent) return;
    if (due) setDueDate(due);
    const draft = readDraft(window.localStorage);
    if (!draft) return;
    draftRef.current = draft;
    draftPlace.current = { project: draft.project, key: draft.destination };
    draftBoxes.current = { project: draft.project, openPr: draft.openPr, autoMerge: draft.autoMerge, aiReview: draft.aiReview };
    setTitle(draft.title || '');
    setBody(draft.body || '');
    setBodyKey((key) => key + 1);
    setAssignToMe(draft.assignToMe !== false);
    setDueDate(due || draft.dueDate || '');
    setEstimate(draft.estimate || null);
    setPriority(draft.priority || 'none');
  }, [open, initial, parent, due]);

  useEffect(() => {
    if (!open) { setLoaded(false); setWaited(false); return undefined; }
    const timer = setTimeout(() => setWaited(true), 1200);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open || parent) return undefined;
    let live = true;
    Promise.all([apiFetch('/clients'), apiFetch('/projects'), fixedClient || fixedProject || initial?.client ? {} : lookingAt()]).then(([clientList, projectList, seen]) => {
      if (!live) return;
      const usable = projectList;
      setClients(clientList.filter((item) => usable.some((candidate) => candidate.client_slug === item.slug)));
      setProjects(projectList);
      // From a client's or project's page, that is where it starts; elsewhere, where the abandoned form was, else the last pair used.
      const draft = draftRef.current;
      const last = draft && !fixedClient && !fixedProject ? { ...lastChoice(), client: draft.client, project: draft.project } : lastChoice();
      const lookedAt = fixedProject ?? seen.project;
      const own = lookedAt ? projectList.find((item) => item.id === lookedAt) : null;
      const suggested = initial?.client && usable.some((item) => item.client_slug === initial.client) ? initial.client : null;
      const pinned = fixedClient || suggested || seen.client;
      const wantedClient = own?.client_slug || pinned || last.client;
      const picked = usable.some((item) => item.client_slug === wantedClient) ? wantedClient : '';
      setClientSlug(picked);
      const options = usable.filter((item) => item.client_slug === picked);
      const wantedProject = own?.id ?? (pinned && pinned !== last.client ? null : last.project);
      setProjectId(String(options.find((item) => item.id === wantedProject)?.id ?? (options.length === 1 ? options[0].id : '')));
      setProblem(null);
      setLoaded(true);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, parent, fixedClient, fixedProject, initial?.client]);

  const clientColor = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const chosenDestination = destinations?.find((item) => keyOf(item) === destination) || null;
  // Who "me" is where the task will be made: the account pm uses there.
  const meName = chosenDestination ? assignees[chosenDestination.source] : null;
  // Tasks in pm, ClickUp and Linear have a priority pm can set; GitHub's have none (and pm cannot make Jira's).
  const priorityAllowed = ['clickup', 'linear', 'pm'].includes(parent ? parent.source : chosenDestination?.source);
  const dueDateAllowed = parent ? parent.source !== 'github' : destinations === null ? true : supportsDueDate(chosenDestination);
  const repeatAllowed = !parent && chosenDestination?.source === 'pm';

  // The boxes follow the chosen project's settings (a project's own pull request choice, else its client's).
  useEffect(() => {
    const chosen = projects.find((item) => String(item.id) === String(projectId));
    const boxes = draftBoxes.current;
    if (chosen && boxes && String(boxes.project) === String(projectId)) {
      // The abandoned form's choice, once: changing the project afterwards starts from that project's settings again.
      draftBoxes.current = null;
      setOpenPr(Boolean(boxes.openPr));
      setAutoMerge(Boolean(boxes.autoMerge));
      setAiReview(Boolean(boxes.aiReview));
      return;
    }
    setOpenPr(Boolean(chosen && (chosen.auto_pr ?? chosen.client_auto_pr)));
    setAutoMerge(Boolean(chosen?.auto_merge) && !(chosen?.ai_review && (chosen.auto_pr ?? chosen.client_auto_pr)));
    setAiReview(Boolean(chosen?.ai_review));
  }, [projects, projectId]);

  const chosenProject = projects.find((item) => String(item.id) === String(projectId));
  const canStartAgent = !parent && Boolean(chosenProject?.repos?.length);
  // What the main button does besides making the task: the type of agent last started on this project, or nothing (just "Create") where
  // there is no history and no folder for a coding agent.
  const lastType = chosenProject?.last_agent_type;
  // Design is offered once a design tool is connected (Settings), which is read when the form opens.
  const [designReady, setDesignReady] = useState(false);
  useEffect(() => {
    if (!open || parent) return undefined;
    let live = true;
    apiFetch('/settings').then((found) => { if (live) setDesignReady(Boolean(found.design_tools?.length)); }).catch(() => {});
    return () => { live = false; };
  }, [open, parent]);
  const mainType = parent ? null : suggestedAgentType({ last: lastType, canCode: canStartAgent, canResearch: lastType === 'research' || lastType === 'design', canDesign: designReady });

  // Every project, the chosen client's first: picking one fills in its client.
  const projectOptions = useMemo(() => [...projects].sort((left, right) => Number(right.client_slug === clientSlug) - Number(left.client_slug === clientSlug)), [projects, clientSlug]);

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
      const place = draftPlace.current;
      const abandonedKey = place && String(place.project) === String(projectId) ? place.key : null;
      if (abandonedKey) draftPlace.current = null;
      const rememberedKey = lastChoice().destinations?.[projectId];
      const kept = found.destinations.find((item) => keyOf(item) === abandonedKey) || found.destinations.find((item) => keyOf(item) === rememberedKey) || found.destinations[0];
      setDestination(kept ? keyOf(kept) : '');
      if (found.problems?.length && !found.destinations.length) setProblem(found.problems[0]);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [open, parent, projectId]);

  // Closing without making the task (Esc, a click outside, the corner X) keeps what was typed for the next time (not for a subtask or a form started from a comment).
  function changeOpen(next) {
    if (!next && open && !parent && !initial) {
      saveDraft(window.localStorage, {
        title, body, client: clientSlug, project: projectId ? Number(projectId) : null, destination, assignToMe, dueDate, estimate, priority, openPr, autoMerge, aiReview
      });
    }
    setOpen(next);
  }

  function clearFields() {
    setTitle('');
    setBody('');
    setBodyKey((key) => key + 1);
    setDueDate('');
    setEstimate(null);
    setPriority('none');
    setRepeat(null);
    setShowDays(0);
    setAgent(null);
  }

  // The Cancel button throws the form away: nothing is kept for the next time. (Closing it any other way, with Esc or a click outside, keeps it.)
  function cancel() {
    if (!parent && !initial) { clearDraft(window.localStorage); clearFields(); }
    setOpen(false);
  }

  function chooseClient(slug) {
    setClientSlug(slug);
    const options = projects.filter((item) => item.client_slug === slug);
    setProjectId(options.length === 1 ? String(options[0].id) : '');
  }

  function chooseProject(id) {
    const chosen = projects.find((item) => String(item.id) === String(id));
    if (chosen) setClientSlug(chosen.client_slug);
    setProjectId(id);
  }

  // `type` says which agent starts too ('coding', 'research' or 'design'), or none (null): the main button's, or one from the menu.
  // `keepOpen` leaves the form up with the same client, project and options, for the next task.
  async function create(event, type, keepOpen = false) {
    event.preventDefault();
    const chosen = destinations?.find((item) => keyOf(item) === destination);
    const repos = chosenProject?.repos;
    setBusy(true);
    setProblem(null);
    try {
      const made = await apiFetch('/tasks', { method: 'POST', body: parent
        ? { parent_id: parent.id, title, ...(body.trim() && { body }), assign_to_me: assignToMe, ...(dueDate && dueDateAllowed && { due_date: dueDate }), ...(estimate && { estimate_minutes: estimate }), ...(priorityAllowed && priority !== 'none' && { priority }) }
        : {
          project: Number(projectId), title, ...(body.trim() && { body }), assign_to_me: assignToMe, open_pr: openPr, auto_merge: autoMerge && !(openPr && aiReview), ai_review: openPr && aiReview,
          ...(dueDate && supportsDueDate(chosen) && { due_date: dueDate }), ...(estimate && { estimate_minutes: estimate }), ...(priorityAllowed && priority !== 'none' && { priority }),
          ...(chosen && { destination: { source: chosen.source, kind: chosen.kind, id: chosen.id } }),
          ...(((repeat && chosen?.source === 'pm') || agent) && { schedule: {
            repeat: chosen?.source === 'pm' ? repeat : null, show_days: showDays, zone: zone(), agent: agent && (agent.type === 'coding' ? { ...agent, open_pr: openPr, auto_merge: autoMerge && !(openPr && aiReview), ai_review: openPr && aiReview } : agent)
          } })
        } });
      if (!parent) {
        try {
          window.localStorage.setItem(remembered, JSON.stringify({
            client: clientSlug, project: Number(projectId),
            destinations: { ...lastChoice().destinations, ...(chosen && { [projectId]: keyOf(chosen) }) }
          }));
        } catch { /* remembering is a convenience */ }
      }
      if (!parent && !initial) clearDraft(window.localStorage);
      await onCreated?.(made);
      // Long enough to reach for the button.
      toast.success(made.message || 'Task created', { duration: 8000, action: { label: 'Open', onClick: () => router.push(`/tasks/${made.id}`) } });
      if (keepOpen) {
        setTitle('');
        setBody('');
        setBodyKey((key) => key + 1);
        formRef.current?.querySelector('[aria-label="Title"]')?.focus();
      } else {
        setOpen(false);
        clearFields();
      }
      router.refresh();
      // The task is made either way: the launch reports its own result (and asks which folder, if the project has several).
      // A scheduled agent starts when the task is due, not now.
      if (agent) return;
      if (type === 'coding' && canStartAgent) launch({ taskId: made.id, repos });
      if (type === 'research' && !parent) research({ taskId: made.id });
      if (type === 'design' && !parent) design({ taskId: made.id });
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = parent ? true : waited || (loaded && (!projectId || destinations !== null));
  const cannotCreate = busy || !title.trim() || (!parent && (!projectId || (destinations !== null && !destination)));

  // Beside the buttons: why Create is not available yet, or else the key that does it.
  const hint = busy || !title.trim() ? null : !parent && !projectId ? (clientSlug ? 'Choose a project' : 'Choose a client and project') : null;
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

  // ⌘↩ (Ctrl+↩) makes the task from anywhere in the form, the description included (where ↩ is a new line), as the main button does.
  const keepRef = useRef(null);
  keepRef.current = (event) => create(event, mainType, true);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      // ⌥D and ⌥P: `code`, as ⌥ types another letter on a Mac.
      if (event.altKey && !event.metaKey && !event.ctrlKey && (event.code === 'KeyD' || event.code === 'KeyP')) {
        const field = formRef.current?.querySelector(event.code === 'KeyD' ? '[aria-label="Due date"]' : '[aria-label="Priority"]');
        if (!field || field.disabled) return;
        event.preventDefault();
        field.focus();
        if (event.code === 'KeyD') field.showPicker?.();
        else field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        return;
      }
      if (cannotCreate || !(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey && !parent) keepRef.current(event);
      else formRef.current?.requestSubmit();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, cannotCreate, parent]);

  return (
    <>
      {controlled ? null : <Button type="button" variant={variant} size={size} className={className} onClick={() => setOpen(true)} aria-label={icon ? label : undefined} title={icon ? label : undefined}><Plus aria-hidden="true" />{icon ? null : ` ${label}`}</Button>}
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent draggable className="max-w-2xl gap-0 p-0">
          <DialogTitle className="sr-only">{parent ? 'New subtask' : 'New task'}</DialogTitle>
          <DialogDescription className="sr-only">{parent ? 'Created as a subtask at the task’s source.' : 'Choose where to create it.'}</DialogDescription>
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
                  <RichSelect aria-label="Project" value={projectId} onValueChange={chooseProject} placeholder="Project" className={chip}
                    options={projectOptions.map((item) => ({ value: String(item.id), label: item.name, description: item.client_name, icon: <ColorDot color={clientColor[item.client_slug]} /> }))} />
                  {destinations?.length > 1 ? (
                    // With only one place there is nothing to choose, so it is not shown. Rarely changed from here (it starts on where this project's tasks were last made): small grey text, no box until it is pointed at, reading "in Linear · Eng".
                    <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination} className={cn(chip, 'border-transparent bg-transparent text-muted-foreground shadow-none hover:border-input')}
                      options={destinations.map((item) => {
                        const { text, kind } = destinationParts(item);
                        return { value: keyOf(item), label: text, triggerLabel: `in ${item.label.replace(/ \(team\)$/, '')}`, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
                      })} />
                  ) : null}
                </>}
              </div>
              {initial?.hint || initial?.alternatives?.length ? (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  {initial.hint && clientSlug === initial.client ? <span>Client: {String(initial.hint).replace(/\.$/, '')}.</span> : null}
                  {(initial.alternatives || []).filter((item) => item.slug !== clientSlug && clients.some((candidate) => candidate.slug === item.slug)).map((item) => (
                    <button key={item.slug} type="button" className="underline underline-offset-2 hover:text-foreground" title={item.reason} onClick={() => chooseClient(item.slug)}>Use {item.name}</button>
                  ))}
                </p>
              ) : null}
              <Input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus required maxLength={500} aria-label="Title" placeholder="Task title"
                className="h-auto border-0 px-1 py-0 text-lg font-medium shadow-none focus-visible:ring-0" />
              {/* Marks where the description starts (it has no box of its own). */}
              <div className="-mt-1 border-t border-border/70" aria-hidden="true" />
              {/* A fixed height that scrolls inside: a description that grew the dialog moved it (it is centred) on every new line. */}
              <div className="max-h-[min(12rem,35vh)] overflow-y-auto">
                <MarkdownField key={bodyKey} value={body} onChange={setBody} ariaLabel="Description" placeholder="Add a description…" minHeight="min(12rem, 35vh)" compact links={(parent ? parent.source : chosenDestination?.source) === 'pm'} />
              </div>
              {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
              {open && !parent && clients.length === 0 && !problem ? <p className="text-xs text-muted-foreground">Add a client with a project first.</p> : null}
              <div className="flex flex-wrap items-center gap-1.5">
                <RichSelect aria-label="Assign to" compactValue="me" value={assignToMe ? 'me' : 'nobody'} onValueChange={(next) => setAssignToMe(next === 'me')} className={chip}
                  options={[{ value: 'me', label: meName ? `Me (${meName})` : 'Me', triggerLabel: 'Me', icon: <UserRound /> }, { value: 'nobody', label: 'Nobody', icon: <UserRoundX /> }]} />
                {/* "No Due Date" until a day is chosen: the date field itself is the invisible layer over the chip, so a click opens its own calendar. It is lit while the keyboard is on it (Tab goes through its month, day and year, then its calendar). */}
                <span className="flex items-center gap-1">
                  <span className={cn(chip, 'form-select relative inline-flex items-center gap-1.5 has-[:focus-visible]:border-ring has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50', !dueDateAllowed && 'cursor-not-allowed opacity-50')} title={dueDateAllowed ? 'Due date ⌥D' : 'GitHub issues have no due date.'}>
                    <CalendarDays aria-hidden="true" />
                    {dueDate && dueDateAllowed ? <span>{dayLabel(dueDate)}</span> : <span className="sr-only">No Due Date</span>}
                    <input type="date" value={dueDateAllowed ? dueDate : ''} onChange={(event) => setDueDate(event.target.value)} disabled={!dueDateAllowed} aria-label="Due date"
                      onClick={(event) => event.currentTarget.showPicker?.()} className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
                  </span>
                  {dueDate && dueDateAllowed ? <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => setDueDate('')}>No Due Date</Button> : <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => setDueDate(today())} disabled={!dueDateAllowed}>Today</Button>}
                </span>
                {priorityAllowed ? (
                  <span title="Priority ⌥P">
                    <RichSelect aria-label="Priority" compactValue="none" value={priority} onValueChange={setPriority} className={chip}
                      options={[...priorityChoices({ source: parent ? parent.source : chosenDestination?.source }).filter(([value]) => value !== 'none').map(([value, label]) => ({ value, label, icon: <PriorityMark priority={value} decorative /> })), { value: 'none', label: 'No Priority', icon: <Flag /> }]} />
                  </span>
                ) : null}
                {/* One small chip, "Estimate" until a size is chosen: the sizes stay in its menu. */}
                <RichSelect aria-label="Estimate" compactValue="none" value={estimateSizes.find((item) => item.minutes === estimate)?.size ?? 'none'} onValueChange={(size) => setEstimate(estimateSizes.find((item) => item.size === size)?.minutes ?? null)} className={chip}
                  options={[{ value: 'none', label: 'No Estimate', icon: <Clock /> }, ...estimateSizes.map((item) => ({ value: item.size, label: item.size, description: durationText(item.minutes), icon: <Clock /> }))]} />
                {repeatAllowed ? <RepeatSelect compact rule={repeat} due={dueDate} onChange={setRepeat} /> : null}
                {repeatAllowed && repeat ? <ShowSelect days={showDays} onChange={setShowDays} /> : null}
                {/* An agent needs a day to run on: a due date, or a repeat (which starts today without one). */}
                {!parent && ((dueDate && dueDateAllowed) || (repeat && repeatAllowed) || agent) ? <AgentSchedule compact agent={agent} repos={chosenProject?.repos || []} designReady={designReady} onChange={setAgent} /> : null}
                {/* What an agent does when it finishes only matters when one is started on the task (Create & Code). */}
                {parent || (mainType !== 'coding' && agent?.type !== 'coding') ? null : <>
                  <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
                  <span className="text-[11px] text-muted-foreground">When done:</span>
                  <label className={option} title="Open a pull request when an agent finishes this task. Defaults to the project setting."><input type="checkbox" className="size-3" checked={openPr} onChange={(event) => setOpenPr(event.target.checked)} /> Open a PR</label>
                  {openPr ? <label className={option} title="A second agent reviews the pull request. You merge."><input type="checkbox" className="size-3" checked={aiReview} onChange={(event) => { setAiReview(event.target.checked); if (event.target.checked) setAutoMerge(false); }} /> AI review</label> : null}
                  <label className={option} title="Merge when an agent finishes this task. Defaults to the project setting."><input type="checkbox" className="size-3" checked={autoMerge && !(openPr && aiReview)} onChange={(event) => { setAutoMerge(event.target.checked); if (event.target.checked) setAiReview(false); }} /> Merge</label>
                </>}

              </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2">
              {hint ? <span className="mr-auto text-xs text-muted-foreground sm:mr-1">{hint}</span> : !cannotCreate ? <Kbd className="mr-1" title="Create from anywhere in the form">{mac ? '⌘↩' : 'Ctrl+↩'}</Kbd> : null}
              <Button type="button" variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
              {!parent && !agent ? (
                <AgentSplitButton submit disabled={cannotCreate} className="" menuLabel="More ways to create"
                  label={busy ? 'Creating…' : mainType === 'coding' ? 'Create & Code' : mainType === 'research' ? 'Create & Research' : mainType === 'design' ? 'Create & Design' : 'Create task'}
                  icon={mainType === 'coding' ? <Rocket aria-hidden="true" /> : mainType === 'research' ? <Search aria-hidden="true" /> : mainType === 'design' ? <Palette aria-hidden="true" /> : <Plus aria-hidden="true" />}
                  title={mainType === 'coding' ? 'Make the task and start a coding agent on it' : mainType === 'research' ? 'Make the task and have the AI research it' : mainType === 'design' ? 'Make the task and have the AI design it in your connected design tools' : 'Make the task'}
                  groups={[[
                    mainType !== 'coding' && canStartAgent ? <DropdownMenuItem key="code" onSelect={(event) => create(event, 'coding')}><Rocket aria-hidden="true" /> Create &amp; Code <span className="ml-3 text-xs text-muted-foreground">An agent in a worktree</span></DropdownMenuItem> : null,
                    mainType !== 'research' ? <DropdownMenuItem key="research" onSelect={(event) => create(event, 'research')}><Search aria-hidden="true" /> Create &amp; Research <span className="ml-3 text-xs text-muted-foreground">The AI looks it up</span></DropdownMenuItem> : null,
                    mainType !== 'design' && designReady ? <DropdownMenuItem key="design" onSelect={(event) => create(event, 'design')}><Palette aria-hidden="true" /> Create &amp; Design <span className="ml-3 text-xs text-muted-foreground">The AI works in Doop or Figma</span></DropdownMenuItem> : null,
                    mainType ? <DropdownMenuItem key="plain" onSelect={(event) => create(event, null)}><Plus aria-hidden="true" /> Create task <span className="ml-3 text-xs text-muted-foreground">No agent</span></DropdownMenuItem> : null,
                    <DropdownMenuItem key="keep" onSelect={(event) => create(event, mainType, true)}><ListPlus aria-hidden="true" /> Create and keep open <span className="ml-3 text-xs text-muted-foreground">{mac ? '⇧⌘↩' : 'Ctrl+Shift+↩'}</span></DropdownMenuItem>
                  ]]} />
              ) : (
                <Button type="submit" size="sm" disabled={cannotCreate}><Plus aria-hidden="true" /> {busy ? 'Creating…' : parent ? 'Create subtask' : 'Create task'}</Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
