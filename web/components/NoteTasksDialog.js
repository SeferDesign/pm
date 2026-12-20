'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Circle, CircleCheck, ListPlus, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels, today } from '../lib/format.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import { newTaskBody, proposalFrom } from '../lib/note-proposals.js';
import { useTaskPlaces } from './workflow/useTaskPlaces.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import { cn } from '../lib/utils.js';
import MarkdownField, { PreviewToggle } from './MarkdownField.js';

const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);
// A small field for a row of options, as New task's; the place is quieter still.
const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
const quiet = 'border-transparent bg-transparent text-muted-foreground shadow-none hover:border-input';
const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;

/**
 * Highlighted text (the whole note when nothing is highlighted) → tasks. AI (through pm agent) proposes them; you untick, edit, pick where they go, and pm creates
 * the ones you keep at GitHub, ClickUp or Linear. Opens whenever `selection` is set.
 *
 * With `lines` (`[{ line, title }]`, the checklist items to make tasks of) there is no AI: each line is a task to review as the others are. `onCreated`
 * gets what was made (`[{ line, id }]`) so the note can link its lines to the tasks.
 */
export default function NoteTasksDialog({ note, selection, lines = null, onClose, onCreated = null }) {
  const router = useRouter();
  const open = (selection !== null && selection !== undefined) || Boolean(lines);
  const [phase, setPhase] = useState('asking');
  const [problem, setProblem] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [projects, setProjects] = useState([]);
  const [clients, setClients] = useState([]);

  // Ask, then wait for the answer.
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    let timer = null;
    setPhase('asking');
    setProblem(null);
    setTasks([]);
    const started = Date.now();
    const loadPlaces = () => Promise.all([apiFetch('/projects'), apiFetch('/clients')]).then(([projectList, clientList]) => {
      if (!live) return;
      setProjects(projectList.filter(connected));
      setClients(clientList);
    }).catch(() => {});
    if (lines) {
      setTasks(lines.map((item, id) => proposalFrom({ title: item.title, line: item.line }, id)));
      setPhase('review');
      loadPlaces();
      return () => { live = false; };
    }
    const poll = async (id) => {
      try {
        const answer = await apiFetch(`/notes/pm/suggestions/${id}`);
        if (!live) return;
        if (answer.status === 'done') {
          setTasks(answer.tasks.map((task, id) => proposalFrom(task, id)));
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
    loadPlaces();
    return () => { live = false; clearTimeout(timer); };
  }, [open, selection, lines, note.id]);

  const { projectId, setProjectId, destinations, destination, setDestination, placeOf } = useTaskPlaces({ enabled: open, projects, preferredProjectId: note.project?.id, tasks, onProblem: setProblem });

  const colorOf = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);
  const projectOptions = projects.map((item) => ({ value: String(item.id), label: item.name, description: item.client_name, icon: <ColorDot color={colorOf[item.client_slug]} /> }));
  const placeOption = (item) => {
    const { text, kind } = destinationParts(item);
    return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
  };
  const kept = tasks.filter((task) => task.keep && task.title.trim());
  // GitHub issues have no due date.
  const dueAllowed = (task) => { const there = placeOf(task); return there.list === null ? true : supportsDueDate(there.chosen); };
  const edit = (index, change) => setTasks((list) => list.map((task, at) => (at === index ? { ...task, ...change } : task)));

  async function create() {
    setPhase('creating');
    setProblem(null);
    let made = 0;
    let first = null;
    const madeLines = [];
    for (const task of kept) {
      const there = placeOf(task);
      const chosen = there.chosen;
      try {
        const created = await apiFetch('/tasks', { method: 'POST', body: newTaskBody(task, there.projectId, chosen) });
        first ??= created;
        made += 1;
        if (task.line && created?.id) madeLines.push({ line: task.line, id: created.id });
      } catch (failure) {
        setProblem(`Created ${made} of ${kept.length}. “${task.title}”: ${failure.message}`);
        setTasks((list) => list.slice(list.indexOf(task)));
        setPhase('review');
        if (madeLines.length) onCreated?.(madeLines);
        router.refresh();
        return;
      }
    }
    // One task made is one click away; several are in the list.
    toast.success(`Created ${made} task${made === 1 ? '' : 's'}`, { duration: 8000, action: made === 1 && first?.id ? { label: 'Open', onClick: () => router.push(`/tasks/${first.id}`) } : undefined });
    if (madeLines.length) onCreated?.(madeLines);
    router.refresh();
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && phase !== 'creating') onClose(); }}>
      <DialogContent className="max-h-[90dvh] gap-3 overflow-y-auto sm:max-w-2xl">
        <DialogTitle className="flex items-center gap-2">{lines ? <ListPlus className="size-4" aria-hidden="true" /> : <Sparkles className="size-4" aria-hidden="true" />} {lines ? 'Tasks from your checklist' : 'Tasks from your note'}</DialogTitle>
        <DialogDescription>{lines ? 'Each unticked item you chose is a task. Nothing is created until you say so, and the items link to their tasks afterwards.' : 'AI suggests tasks from the text you highlighted, or the whole note. Nothing is created until you say so.'}</DialogDescription>

        {phase === 'asking' ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Spinner /> Asking AI through pm agent on your Mac…</p>
        ) : null}
        {phase === 'none' ? <p className="py-4 text-sm text-muted-foreground">AI found nothing to do in that text.</p> : null}

        {phase === 'review' || phase === 'creating' ? (
          <div className="grid gap-3">
            {/* Where they go, along the top; the place is small grey text, since it rarely changes. */}
            <div className="flex flex-wrap items-center gap-1.5">
              <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} placeholder="Project" options={projectOptions} className={chip} />
              {destinations && destinations.length > 1 ? (
                <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination} options={destinations.map(placeOption)} className={cn(chip, quiet)} />
              ) : destinations?.length === 1 ? (
                <p className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
                  <BrandIcon source={destinations[0].source} title={sourceLabels[destinations[0].source]} className="size-3.5" /> {destinationParts(destinations[0]).text}
                </p>
              ) : null}
            </div>
            <ul className="grid gap-2">
              {tasks.map((task, index) => (
                <li key={task.id} className={cn('grid gap-1.5 rounded-lg border border-border bg-muted/30 p-2.5', !task.keep && 'opacity-60')}>
                  <div className="flex items-center gap-2">
                    <button type="button" role="checkbox" aria-checked={task.keep} aria-label="Create this task" onClick={() => edit(index, { keep: !task.keep })}
                      className={cn('shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', task.keep ? 'text-primary' : 'text-muted-foreground')}>
                      {task.keep ? <CircleCheck className="size-4" aria-hidden="true" /> : <Circle className="size-4" aria-hidden="true" />}
                    </button>
                    <Input value={task.title} onChange={(event) => edit(index, { title: event.target.value })} maxLength={500} aria-label="Title" disabled={!task.keep}
                      className="h-auto border-0 bg-transparent px-1 py-0 text-sm font-medium shadow-none focus-visible:ring-0" />
                    {task.keep ? <PreviewToggle preview={task.preview} onChange={(on) => edit(index, { preview: on })} what="this description" /> : null}
                  </div>
                  {task.keep ? (
                    <MarkdownField key={task.id} value={task.body} onChange={(text) => edit(index, { body: text })} ariaLabel="Description" placeholder="Add a description…" minHeight="3rem" compact
                      preview={task.preview} />
                  ) : null}
                  {task.keep ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="flex items-center gap-1">
                        <input type="date" value={dueAllowed(task) ? task.due : ''} onChange={(event) => edit(index, { due: event.target.value })}
                          disabled={!dueAllowed(task)} aria-label="Due date" title={dueAllowed(task) ? undefined : 'GitHub issues have no due date.'}
                          className={cn(chip, 'rounded-md border border-input bg-background disabled:cursor-not-allowed disabled:opacity-50')} />
                        <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => edit(index, { due: today() })} disabled={!dueAllowed(task) || task.due === today()}>Today</Button>
                      </span>
                      <label className="flex items-center gap-1.5 px-1 text-xs" title="Make this one in another project, or another place, than the rest">
                        <input type="checkbox" checked={task.custom}
                          onChange={(event) => edit(index, event.target.checked ? { custom: true, projectId: task.projectId || projectId, destination: task.destination || destination } : { custom: false })} />
                        Somewhere else
                      </label>
                      {task.custom ? (
                        <>
                          <RichSelect aria-label="Project for this task" value={task.projectId} onValueChange={(next) => edit(index, { projectId: next, destination: '' })} placeholder="Project"
                            options={projectOptions} className={chip} />
                          {placeOf(task).list?.length > 1 ? (
                            <RichSelect aria-label="Create this task in" value={placeOf(task).chosen ? keyOf(placeOf(task).chosen) : ''} onValueChange={(next) => edit(index, { destination: next })}
                              options={placeOf(task).list.map(placeOption)} className={cn(chip, quiet)} />
                          ) : placeOf(task).list?.length === 1 ? (
                            <p className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground">
                              <BrandIcon source={placeOf(task).list[0].source} title={sourceLabels[placeOf(task).list[0].source]} className="size-3.5" /> {destinationParts(placeOf(task).list[0]).text}
                            </p>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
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
