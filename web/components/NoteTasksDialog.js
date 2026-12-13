'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels, today } from '../lib/format.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import { Textarea } from './ui/textarea.js';

const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);
const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;

/**
 * Highlighted text (the whole note when nothing is highlighted) → tasks. AI (through pm agent) proposes them; you untick, edit, pick where they go, and pm creates
 * the ones you keep at GitHub, ClickUp or Linear. Opens whenever `selection` is set.
 */
export default function NoteTasksDialog({ note, selection, onClose }) {
  const router = useRouter();
  const open = selection !== null && selection !== undefined;
  const [phase, setPhase] = useState('asking');
  const [problem, setProblem] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [clients, setClients] = useState([]);
  const [projectId, setProjectId] = useState('');
  const [destinations, setDestinations] = useState(null);
  const [destination, setDestination] = useState('');
  // The places of the projects some tasks were sent to instead, by project id.
  const [otherPlaces, setOtherPlaces] = useState({});

  // Ask, then wait for the answer.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    let timer = null;
    setPhase('asking');
    setProblem(null);
    setTasks([]);
    const started = Date.now();
    const poll = async (id) => {
      try {
        const answer = await apiFetch(`/notes/pm/suggestions/${id}`);
        if (!live) return;
        if (answer.status === 'done') {
          setTasks(answer.tasks.map((task) => ({ ...task, keep: true, due: '', custom: false, projectId: '', destination: '' })));
          setPhase(answer.tasks.length ? 'review' : 'none');
        } else if (answer.status === 'failed' || answer.status === 'expired') {
          setProblem(answer.message || 'AI could not answer');
          setPhase('failed');
        } else if (Date.now() - started > giveUpAfter) {
          setProblem('AI has not answered in four minutes. Is pm agent running on your Mac?');
          setPhase('failed');
        } else {
          timer = setTimeout(() => poll(id), pollEvery);
        }
      } catch (failure) {
        if (live) { setProblem(failure.message); setPhase('failed'); }
      }
    };
    apiFetch(`/notes/pm/${note.id}/tasks`, { method: 'POST', body: { selection } })
      .then((asked) => live && poll(asked.id))
      .catch((failure) => { if (live) { setProblem(failure.message); setPhase('failed'); } });
    Promise.all([apiFetch('/projects'), apiFetch('/clients')]).then(([projectList, clientList]) => {
      if (!live) return;
      const usable = projectList.filter(connected);
      setProjects(usable);
      setClients(clientList);
      setProjectId(String(usable.find((item) => item.id === note.project?.id)?.id ?? ''));
    }).catch(() => {});
    return () => { live = false; clearTimeout(timer); };
  }, [open, selection, note.id, note.project?.id]);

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

  const colorOf = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const chosenDestination = destinations?.find((item) => keyOf(item) === destination) || null;
  const projectOptions = projects.map((item) => ({ value: String(item.id), label: item.name, description: item.client_name, icon: <ColorDot color={colorOf[item.client_slug]} /> }));
  const placeOption = (item) => {
    const { text, kind } = destinationParts(item);
    return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
  };
  const kept = tasks.filter((task) => task.keep && task.title.trim());
  // Where a task goes: its own project and place when it has them, else the ones chosen at the top. `list` is null until loaded.
  const placeOf = (task) => {
    if (!task.custom) return { projectId, list: destinations, chosen: chosenDestination, ready: Boolean(projectId) && (destinations === null || Boolean(destination)) };
    const list = otherPlaces[task.projectId] ?? null;
    const chosen = list?.find((item) => keyOf(item) === task.destination) || list?.[0] || null;
    return { projectId: task.projectId, list, chosen, ready: Boolean(task.projectId) && Boolean(chosen) };
  };
  // GitHub issues have no due date.
  const dueAllowed = (task) => { const there = placeOf(task); return there.list === null ? true : supportsDueDate(there.chosen); };
  const otherProjects = [...new Set(tasks.filter((task) => task.keep && task.custom && task.projectId).map((task) => task.projectId))].filter((id) => !(id in otherPlaces)).join(',');
  useEffect(() => {
    if (!open || !otherProjects) return undefined;
    let live = true;
    for (const id of otherProjects.split(',')) {
      apiFetch(`/projects/${id}/destinations`).then((found) => {
        if (!live) return;
        setOtherPlaces((places) => ({ ...places, [id]: found.destinations }));
        if (found.problems?.length && !found.destinations.length) setProblem(found.problems[0]);
      }).catch((failure) => { if (live) { setOtherPlaces((places) => ({ ...places, [id]: [] })); setProblem(failure.message); } });
    }
    return () => { live = false; };
  }, [open, otherProjects]);
  const edit = (index, change) => setTasks((list) => list.map((task, at) => (at === index ? { ...task, ...change } : task)));

  async function create() {
    setPhase('creating');
    setProblem(null);
    let made = 0;
    let first = null;
    for (const task of kept) {
      const there = placeOf(task);
      const chosen = there.chosen;
      try {
        const created = await apiFetch('/tasks', { method: 'POST', body: {
          project: Number(there.projectId), title: task.title.trim(), ...(task.body?.trim() && { body: task.body }),
          ...(task.due && supportsDueDate(chosen) && { due_date: task.due }),
          ...(chosen && { destination: { source: chosen.source, kind: chosen.kind, id: chosen.id } })
        } });
        first ??= created;
        made += 1;
      } catch (failure) {
        setProblem(`Created ${made} of ${kept.length}. “${task.title}”: ${failure.message}`);
        setTasks((list) => list.slice(list.indexOf(task)));
        setPhase('review');
        router.refresh();
        return;
      }
    }
    // One task made is one click away; several are in the list.
    toast.success(`Created ${made} task${made === 1 ? '' : 's'}`, { duration: 8000, action: made === 1 && first?.id ? { label: 'Open', onClick: () => router.push(`/tasks/${first.id}`) } : undefined });
    router.refresh();
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && phase !== 'creating') onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle className="flex items-center gap-2"><Sparkles className="size-4" aria-hidden="true" /> Tasks from your note</DialogTitle>
        <DialogDescription>AI suggests tasks from the text you highlighted, or the whole note. Nothing is created until you say so.</DialogDescription>

        {phase === 'asking' ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Spinner /> Asking AI through pm agent on your Mac…</p>
        ) : null}
        {phase === 'none' ? <p className="py-4 text-sm text-muted-foreground">AI found nothing to do in that text.</p> : null}

        {phase === 'review' || phase === 'creating' ? (
          <div className="grid gap-4">
            <ul className="grid gap-3">
              {tasks.map((task, index) => (
                <li key={index} className={`grid gap-2 rounded-lg border border-border p-3 ${task.keep ? '' : 'opacity-60'}`}>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" className="size-4" checked={task.keep} onChange={(event) => edit(index, { keep: event.target.checked })} />
                    <span className="sr-only">Create this task</span>
                    <Input value={task.title} onChange={(event) => edit(index, { title: event.target.value })} maxLength={500} aria-label="Title" disabled={!task.keep} />
                  </label>
                  {task.keep ? (
                    <Textarea value={task.body} onChange={(event) => edit(index, { body: event.target.value })} rows={task.body ? 3 : 1}
                      placeholder="Description" aria-label="Description" className="text-sm" />
                  ) : null}
                  {task.keep ? (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="form-label">Due date <span className="font-normal text-muted-foreground">(optional)</span></span>
                      <Input type="date" value={dueAllowed(task) ? task.due : ''} onChange={(event) => edit(index, { due: event.target.value })}
                        disabled={!dueAllowed(task)} aria-label="Due date" className="w-auto" />
                      <Button type="button" variant="outline" size="sm" onClick={() => edit(index, { due: today() })} disabled={!dueAllowed(task) || task.due === today()}>Today</Button>
                      {!dueAllowed(task) ? <span className="text-xs text-muted-foreground">GitHub issues have no due date.</span> : null}
                    </div>
                  ) : null}
                  {task.keep ? (
                    <div className="grid gap-2">
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4" checked={task.custom}
                          onChange={(event) => edit(index, event.target.checked ? { custom: true, projectId: task.projectId || projectId, destination: task.destination || destination } : { custom: false })} />
                        Make this one somewhere else
                      </label>
                      {task.custom ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="grid gap-1 text-sm">
                            <span className="form-label">Project</span>
                            <RichSelect aria-label="Project for this task" value={task.projectId} onValueChange={(next) => edit(index, { projectId: next, destination: '' })} placeholder="Choose a project…"
                              options={projectOptions} />
                          </div>
                          {placeOf(task).list?.length > 1 ? (
                            <div className="grid gap-1 text-sm">
                              <span className="form-label">Create in</span>
                              <RichSelect aria-label="Create this task in" value={placeOf(task).chosen ? keyOf(placeOf(task).chosen) : ''} onValueChange={(next) => edit(index, { destination: next })}
                                options={placeOf(task).list.map(placeOption)} />
                            </div>
                          ) : placeOf(task).list?.length === 1 ? (
                            <p className="flex items-center gap-2 self-end pb-2 text-xs text-muted-foreground">
                              <BrandIcon source={placeOf(task).list[0].source} title={sourceLabels[placeOf(task).list[0].source]} className="size-3.5" /> Created in {destinationParts(placeOf(task).list[0]).text}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1 text-sm">
                <span className="form-label">Project</span>
                <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} placeholder="Choose a project…" options={projectOptions} />
              </div>
              {destinations && destinations.length > 1 ? (
                <div className="grid gap-1 text-sm">
                  <span className="form-label">Create in</span>
                  <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination}
                    options={destinations.map(placeOption)} />
                </div>
              ) : destinations?.length === 1 ? (
                <p className="flex items-center gap-2 self-end pb-2 text-xs text-muted-foreground">
                  <BrandIcon source={destinations[0].source} title={sourceLabels[destinations[0].source]} className="size-3.5" /> Created in {destinationParts(destinations[0]).text}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={phase === 'creating'}>{phase === 'review' ? 'Cancel' : 'Close'}</Button>
          {phase === 'review' || phase === 'creating' ? (
            <Button type="button" onClick={create} disabled={phase === 'creating' || !kept.length || !kept.every((task) => placeOf(task).ready)}>
              {phase === 'creating' ? 'Creating…' : `Create ${kept.length} task${kept.length === 1 ? '' : 's'}`}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
