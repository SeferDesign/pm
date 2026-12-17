'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Circle, CircleCheck, Flag, NotebookPen, Plus, Ruler, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import { draftsFrom, groupTasks, keptMilestones, keptTasks, summaryText, taskBody } from '../lib/scope.js';
import { cn } from '../lib/utils.js';
import BrandIcon from './BrandIcon.js';
import { EstimateField } from './EstimateField.js';
import MarkdownField, { PreviewToggle } from './MarkdownField.js';
import { NewRepoFields, useNewRepo } from './NewGithubRepo.js';
import { TeamSelect, useInitiativeTeams } from './OnboardingForm.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import { Textarea } from './ui/textarea.js';

const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;
const textLimit = 100000;
const newProject = 'new';
// A small field for a row of options, as New Task's.
const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
const hasPlace = (project) => Boolean(project.github_repo || project.github_repos?.length || project.clickup_targets?.length || project.linear_targets?.length);
const firstSource = (project) => (project.linear_targets?.length ? 'linear' : project.clickup_targets?.length ? 'clickup' : 'github');

function Card({ title, children, className }) {
  return (
    <section className={cn('grid gap-3 rounded-lg border border-border bg-card p-4', className)}>
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The Scope a Project workflow. Paste a brief, an email or a call transcript (or choose a note), and AI (through pm agent) proposes a project: its
 * milestones and tasks. You edit the proposal, and only when you confirm does pm make the project (or add to one that exists), its milestones and
 * the tasks, where the project keeps its work (Linear, ClickUp or GitHub). `initial` presets the form from the address: `client`, `project`, `note`,
 * and `launch` to come back to an answer after a reload.
 */
export default function ScopeForm({ clients, projects, notes, linearConnected, githubConnected, initial = {} }) {
  const router = useRouter();
  const noteFirst = initial.note ? notes.find((item) => String(item.id) === initial.note) : null;
  const [phase, setPhase] = useState(initial.launch ? 'asking' : 'brief');
  const [launchId, setLaunchId] = useState(initial.launch || null);
  const [problem, setProblem] = useState(null);
  const [from, setFrom] = useState(noteFirst ? 'note' : 'paste');
  const [text, setText] = useState('');
  const [noteId, setNoteId] = useState(noteFirst ? String(noteFirst.id) : '');
  const initialProject = initial.project ? projects.find((item) => String(item.id) === initial.project) : null;
  const [clientSlug, setClientSlug] = useState(initialProject?.client_slug || initial.client || noteFirst?.client?.slug || '');
  const [projectId, setProjectId] = useState(initialProject ? String(initialProject.id) : noteFirst?.project ? String(noteFirst.project.id) : newProject);

  // The proposal, as the drafts you edit.
  const [drafts, setDrafts] = useState(null);
  const [place, setPlace] = useState('');
  const [destinations, setDestinations] = useState(null);
  const [destination, setDestination] = useState('');
  // The project, once it is made: a later try after a task failed adds the rest to it.
  const [made, setMade] = useState(null);

  const client = clients.find((item) => item.slug === clientSlug) || null;
  const existing = projectId !== newProject ? projects.find((item) => String(item.id) === projectId) || null : null;
  const clientProjects = useMemo(() => projects.filter((item) => item.client_slug === clientSlug && item.status !== 'done'), [projects, clientSlug]);
  const siblings = useMemo(() => clientProjects.filter(hasPlace), [clientProjects]);
  const reviewing = phase === 'review' || phase === 'creating';
  const edit = (change) => setDrafts((current) => ({ ...current, ...change }));
  const editItem = (key, id, change) => setDrafts((current) => ({ ...current, [key]: current[key].map((item) => (item.id === id ? { ...item, ...change } : item)) }));

  // Ask, then wait for the answer.
  const started = useRef(Date.now());
  useEffect(() => {
    if (phase !== 'asking' || !launchId) return undefined;
    let live = true;
    let timer = null;
    const poll = async () => {
      try {
        const answer = await apiFetch(`/workflows/scope/${launchId}`);
        if (!live) return;
        if (answer.status === 'done') {
          // Coming back to an answer by its address: the client and project it was asked for.
          if (!clientSlug && answer.client_id) setClientSlug(clients.find((item) => item.id === answer.client_id)?.slug || '');
          if (projectId === newProject && answer.project_id) setProjectId(String(answer.project_id));
          setDrafts(draftsFrom(answer.proposal));
          setPhase(answer.proposal.tasks.length || answer.proposal.milestones.length ? 'review' : 'none');
        } else if (answer.status === 'failed' || answer.status === 'expired') {
          setProblem(answer.message || 'AI could not answer');
          setPhase('brief');
        } else if (Date.now() - started.current > giveUpAfter) {
          setProblem('AI has not answered in four minutes. Is pm agent running on your Mac?');
          setPhase('brief');
        } else {
          timer = setTimeout(poll, pollEvery);
        }
      } catch (failure) {
        if (live) { setProblem(failure.message); setPhase('brief'); }
      }
    };
    poll();
    return () => { live = false; clearTimeout(timer); };
    // The client and project are only read once, when the answer arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, launchId]);

  async function ask(event) {
    event.preventDefault();
    setProblem(null);
    try {
      const asked = await apiFetch('/workflows/scope', { method: 'POST', body: {
        ...(from === 'note' ? { note_id: Number(noteId) } : { text }), client: clientSlug, ...(existing && { project: existing.id })
      } });
      started.current = Date.now();
      setLaunchId(asked.id);
      setPhase('asking');
      window.history.replaceState(null, '', `/workflows/scope?launch=${asked.id}`);
    } catch (failure) {
      setProblem(failure.message);
    }
  }

  // Where the work goes. An existing project, or a new project's same-as sibling, has places to choose from; a new Linear project or GitHub
  // repository has just the one it makes.
  const placeOptions = useMemo(() => {
    const list = [];
    if (client?.linear_initiative?.id && linearConnected) list.push({ value: 'linear', label: 'A new Linear project', description: client.linear_initiative.name || undefined, icon: <BrandIcon source="linear" title="Linear" /> });
    for (const item of siblings) list.push({ value: `same:${item.id}`, label: `Same place as ${item.name}`, icon: <BrandIcon source={firstSource(item)} title={firstSource(item)} /> });
    if (githubConnected) list.push({ value: 'github', label: 'A new GitHub repository', icon: <BrandIcon source="github" title="GitHub" /> });
    return list;
  }, [client, siblings, linearConnected, githubConnected]);
  useEffect(() => {
    if (!reviewing || existing || made) return;
    if (!placeOptions.some((option) => option.value === place)) setPlace(placeOptions[0]?.value || '');
  }, [reviewing, existing, made, placeOptions, place]);

  const placeProject = made ? String(made.id) : existing ? String(existing.id) : place.startsWith('same:') ? place.slice(5) : '';
  useEffect(() => {
    setDestinations(null);
    setDestination('');
    if (!reviewing || !placeProject) return undefined;
    let live = true;
    apiFetch(`/projects/${placeProject}/destinations`).then((found) => {
      if (!live) return;
      setDestinations(found.destinations);
      setDestination(found.destinations[0] ? keyOf(found.destinations[0]) : '');
      if (found.problems?.length && !found.destinations.length) setProblem(found.problems[0]);
    }).catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [reviewing, placeProject]);

  const wantsLinear = reviewing && !existing && !made && place === 'linear';
  const wantsRepo = reviewing && !existing && !made && place === 'github';
  const linear = useInitiativeTeams(client, wantsLinear, setProblem);
  const repo = useNewRepo(drafts?.name || '', wantsRepo);
  const chosenPlace = destinations?.find((item) => keyOf(item) === destination) || null;
  // GitHub issues have no due date.
  const placeSource = placeProject ? chosenPlace?.source : place === 'linear' ? 'linear' : place === 'github' ? 'github' : null;
  const dueAllowed = !placeSource || supportsDueDate({ source: placeSource });

  const marks = drafts ? keptMilestones(drafts.milestones) : [];
  const tasks = drafts ? keptTasks(drafts.tasks) : [];
  const groups = drafts ? groupTasks(drafts.tasks, drafts.milestones) : [];
  const placeReady = made || existing ? Boolean(chosenPlace) : place === 'linear' ? Boolean(linear.chosen) : place === 'github' ? Boolean(repo.payload) : place.startsWith('same:') ? destinations === null ? false : Boolean(destinations.length) : false;
  const canCreate = phase === 'review' && Boolean(drafts) && (made || existing || drafts.name.trim()) && placeReady && (tasks.length > 0 || marks.length > 0 || !existing);
  const target = existing?.name || made?.name || drafts?.name?.trim() || 'the project';
  const createLabel = phase === 'creating' ? 'Creating…'
    : existing || made ? `Add ${tasks.length} task${tasks.length === 1 ? '' : 's'}${marks.length ? ` and ${marks.length} milestone${marks.length === 1 ? '' : 's'}` : ''} to ${existing?.name || made.name}`
      : `Create project${tasks.length ? ` and ${tasks.length} task${tasks.length === 1 ? '' : 's'}` : ''}`;

  async function create() {
    setPhase('creating');
    setProblem(null);
    let project = made;
    if (!project) {
      try {
        const placeBody = place === 'linear' ? { kind: 'linear', team: linear.chosen?.id, ...(linear.chosen?.account_id && { account: linear.chosen.account_id }) }
          : place === 'github' ? { kind: 'github', repo: repo.payload } : { kind: 'same_as', project: Number(place.slice(5)) };
        const result = await apiFetch('/workflows/scope/project', { method: 'POST', body: {
          client: clientSlug, milestones: marks.map((mark) => ({ name: mark.name.trim(), date: mark.date })),
          ...(existing ? { project: existing.id } : { new: { name: drafts.name.trim(), description: drafts.description.trim(), ...(drafts.targetDate && { target_date: drafts.targetDate }), place: placeBody } })
        } });
        project = { id: result.project.id, name: result.project.name, destinations: result.destinations };
        if (!project.destinations.length) throw new Error(result.problems?.[0] || `${project.name} has nowhere to make tasks yet. Connect GitHub, ClickUp or Linear in its settings`);
        setMade(project);
      } catch (failure) {
        setProblem(failure.message);
        setPhase('review');
        return;
      }
    }
    const there = project.destinations.find((item) => keyOf(item) === destination) || project.destinations[0];
    const dueOk = supportsDueDate(there);
    let count = 0;
    const done = new Set();
    for (const task of tasks) {
      try {
        await apiFetch('/tasks', { method: 'POST', body: { project: project.id, ...taskBody(task, { dueAllowed: dueOk }), destination: { source: there.source, kind: there.kind, id: there.id } } });
        done.add(task.id);
        count += 1;
      } catch (failure) {
        setProblem(`Made ${count} of ${tasks.length} tasks. “${task.title}”: ${failure.message}`);
        setDrafts((current) => ({ ...current, tasks: current.tasks.filter((item) => !done.has(item.id)) }));
        setPhase('review');
        router.refresh();
        return;
      }
    }
    toast.success(project.name, { description: `${count} task${count === 1 ? '' : 's'} made`, action: { label: 'Open', onClick: () => router.push(`/projects/${project.id}`) } });
    router.push(`/projects/${project.id}`);
    router.refresh();
  }

  if (phase === 'brief' || phase === 'asking' || phase === 'none') {
    const note = notes.find((item) => String(item.id) === noteId);
    const ready = clientSlug && (from === 'note' ? note : text.trim());
    return (
      <form className="grid max-w-3xl gap-5" onSubmit={ask}>
        <fieldset className="grid gap-2" aria-label="What to scope from">
          <legend className="form-label mb-1">What do you have?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {[['paste', 'Text to paste', 'A brief, an email, or a call transcript.'], ['note', 'A note', 'One of your pm notes, such as a recorded call.']].map(([value, title, help]) => (
              <label key={value} className={cn('flex cursor-pointer flex-col gap-0.5 rounded-md border p-3 text-sm', from === value ? 'border-primary bg-accent' : 'border-border')}>
                <span className="flex items-center gap-2 font-medium"><input type="radio" name="from" value={value} checked={from === value} onChange={() => setFrom(value)} disabled={phase === 'asking'} />{title}</span>
                <span className="text-xs text-muted-foreground">{help}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {from === 'paste' ? (
          <label className="grid gap-1 text-sm">
            <span className="form-label">Brief, email or transcript</span>
            <Textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={textLimit} rows={12} disabled={phase === 'asking'} placeholder="Paste it here…" />
            <span className="form-help">{text.length ? `${text.length.toLocaleString()} of ${textLimit.toLocaleString()} characters` : 'Up to 100,000 characters, about an hour of a call.'}</span>
          </label>
        ) : (
          <div className="grid gap-1 text-sm">
            <span className="form-label">Note</span>
            <RichSelect aria-label="Note" value={noteId} disabled={phase === 'asking'} placeholder={notes.length ? 'Choose a note…' : 'No notes yet'}
              onValueChange={(next) => {
                setNoteId(next);
                const picked = notes.find((item) => String(item.id) === next);
                if (picked?.client && !clientSlug) setClientSlug(picked.client.slug);
                if (picked?.project && projectId === newProject) { setClientSlug(picked.client?.slug || clientSlug); setProjectId(String(picked.project.id)); }
              }}
              options={notes.map((item) => ({ value: String(item.id), label: item.title, description: item.client?.name, icon: <NotebookPen /> }))} />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1 text-sm">
            <span className="form-label">Client</span>
            <RichSelect aria-label="Client" value={clientSlug} disabled={phase === 'asking'} onValueChange={(slug) => { setClientSlug(slug); setProjectId(newProject); }} placeholder="Choose a client…"
              options={clients.map((item) => ({ value: item.slug, label: item.name, icon: <ColorDot color={item.color} /> }))} />
          </div>
          <div className="grid gap-1 text-sm">
            <span className="form-label">Project</span>
            <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} disabled={!clientSlug || phase === 'asking'}
              options={[{ value: newProject, label: 'A new project', icon: <Plus /> }, ...clientProjects.map((item) => ({ value: String(item.id), label: item.name, icon: <ColorDot color={client?.color} /> }))]} />
          </div>
        </div>
        <p className="text-sm text-muted-foreground">AI reads it through pm agent on your Mac and proposes the project. You review and edit that before anything is created.</p>
        {phase === 'asking' ? <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Spinner /> Asking AI through pm agent on your Mac…</p> : null}
        {phase === 'none' ? <p className="text-sm text-muted-foreground" role="status">AI found no tasks or milestones in that. Try more detail, or a different text.</p> : null}
        {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
        <div><Button type="submit" disabled={!ready || phase === 'asking'}><Sparkles aria-hidden="true" /> {phase === 'asking' ? 'Asking…' : 'Propose a project'}</Button></div>
      </form>
    );
  }

  const busy = phase === 'creating';
  return (
    <div className="grid max-w-3xl gap-5">
      <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        <Ruler className="mr-1.5 inline size-4 align-text-bottom" aria-hidden="true" />
        This is AI&apos;s proposal for {client?.name}. Edit it, untick what you do not want, and nothing is created until you press the button at the bottom.
      </p>

      {made ? (
        <Card title="Project">
          <p className="text-sm">{made.name} was made. Fix what went wrong, and add the rest of its tasks.</p>
          <PlaceFields {...{ destinations, destination, setDestination, projectId: placeProject, existing: true }} />
        </Card>
      ) : existing ? (
        <Card title={`Adding to ${existing.name}`}>
          <PlaceFields {...{ destinations, destination, setDestination, projectId: placeProject, existing: true }} />
        </Card>
      ) : (
        <Card title="New project">
          <label className="grid gap-1 text-sm">
            <span className="form-label">Name</span>
            <Input value={drafts.name} onChange={(event) => edit({ name: event.target.value })} maxLength={120} disabled={busy} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="form-label">Description <span className="font-normal text-muted-foreground">(optional)</span></span>
            <Textarea value={drafts.description} onChange={(event) => edit({ description: event.target.value })} rows={2} maxLength={2000} disabled={busy} placeholder="What the project is for…" />
          </label>
          <label className="grid max-w-48 gap-1 text-sm">
            <span className="form-label">Target date <span className="font-normal text-muted-foreground">(optional)</span></span>
            <Input type="date" value={drafts.targetDate} onChange={(event) => edit({ targetDate: event.target.value })} disabled={busy} />
          </label>
          <div className="grid gap-1 text-sm">
            <span className="form-label">Where its tasks live</span>
            {placeOptions.length ? (
              <RichSelect aria-label="Where its tasks live" value={place} onValueChange={setPlace} options={placeOptions} disabled={busy} />
            ) : (
              <p className="text-sm text-danger">There is nowhere to make tasks yet: connect Linear or GitHub under <Link href="/connections/accounts" className="underline underline-offset-4">Connections</Link>, or add a project for {client?.name} that has a repository or task list.</p>
            )}
            {place === 'linear' ? <TeamSelect teams={linear.teams} team={linear.team} setTeam={linear.setTeam} help="The Linear team the new project belongs to. It is made in the client’s initiative." /> : null}
            {place === 'github' ? <div className="mt-1 rounded-md border border-border p-3"><NewRepoFields repo={repo} /></div> : null}
            {place.startsWith('same:') ? <PlaceFields {...{ destinations, destination, setDestination, projectId: placeProject, existing: false }} /> : null}
          </div>
        </Card>
      )}

      <Card title={`Milestones · ${marks.length}`}>
        {drafts.milestones.length ? (
          <ul className="grid gap-2">
            {drafts.milestones.map((mark) => (
              <li key={mark.id} className={cn('flex flex-wrap items-center gap-2', !mark.keep && 'opacity-60')}>
                <KeepBox keep={mark.keep} onChange={(keep) => editItem('milestones', mark.id, { keep })} what="this milestone" />
                <Flag className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <Input value={mark.name} onChange={(event) => editItem('milestones', mark.id, { name: event.target.value })} maxLength={255} aria-label="Milestone name" disabled={!mark.keep || busy} className="h-8 min-w-40 flex-1" />
                <Input type="date" value={mark.date} onChange={(event) => editItem('milestones', mark.id, { date: event.target.value })} aria-label="Milestone date" disabled={!mark.keep || busy} className="h-8 w-40" />
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No milestones proposed.</p>}
        <p className="text-xs text-muted-foreground">Milestones are kept in pm, on the project&apos;s timeline.</p>
      </Card>

      <section className="grid gap-3" aria-label="Tasks">
        <h2 className="text-sm font-semibold">Tasks · {summaryText(drafts.tasks)}</h2>
        {!dueAllowed ? <p className="text-xs text-muted-foreground">GitHub issues have no due date, so the dates below are not used.</p> : null}
        {groups.map((group) => (
          <div key={group.milestone?.id ?? 'none'} className="grid gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Flag className="size-3.5" aria-hidden="true" />
              {group.milestone ? `${group.milestone.name} · ${group.milestone.date}` : 'No milestone'}
            </h3>
            <ul className="grid gap-2">
              {group.items.map(({ task }) => (
                <TaskCard key={task.id} task={task} milestones={marks} dueAllowed={dueAllowed} busy={busy} onChange={(change) => editItem('tasks', task.id, change)} />
              ))}
            </ul>
          </div>
        ))}
        {!drafts.tasks.length ? <p className="text-sm text-muted-foreground">No tasks proposed.</p> : null}
      </section>

      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={create} disabled={!canCreate || busy}>{busy ? <Spinner /> : null}{createLabel}</Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => { setPhase('brief'); setDrafts(null); setLaunchId(null); setMade(null); window.history.replaceState(null, '', '/workflows/scope'); }}>Start over</Button>
        <span className="text-xs text-muted-foreground">{made ? `Adding to ${target}.` : existing ? '' : 'Makes the project, its milestones and the tasks.'}</span>
      </div>
    </div>
  );
}

/** "Create tasks in": the project's places, one line when there is one. */
function PlaceFields({ destinations, destination, setDestination, existing }) {
  if (destinations === null) return <p className="flex items-center gap-2 text-xs text-muted-foreground"><Spinner /> Loading where its tasks go…</p>;
  if (!destinations.length) {
    return <p className="text-sm text-danger">{existing ? 'This project has no GitHub repository, ClickUp list or Linear team to make tasks in yet. Connect one in its settings.' : 'That project has nowhere to make tasks.'}</p>;
  }
  if (destinations.length === 1) {
    const { text } = destinationParts(destinations[0]);
    return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><BrandIcon source={destinations[0].source} className="size-3.5" /> Tasks are made in {text}</p>;
  }
  return (
    <div className="grid gap-1 text-sm">
      <span className="form-label">Make the tasks in</span>
      <RichSelect aria-label="Make the tasks in" value={destination} onValueChange={setDestination}
        options={destinations.map((item) => { const { text, kind } = destinationParts(item); return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={item.source} /> }; })} />
    </div>
  );
}

function KeepBox({ keep, onChange, what }) {
  return (
    <button type="button" role="checkbox" aria-checked={keep} aria-label={`Create ${what}`} onClick={() => onChange(!keep)}
      className={cn('shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', keep ? 'text-primary' : 'text-muted-foreground')}>
      {keep ? <CircleCheck className="size-4" aria-hidden="true" /> : <Circle className="size-4" aria-hidden="true" />}
    </button>
  );
}

function TaskCard({ task, milestones, dueAllowed, busy, onChange }) {
  return (
    <li className={cn('grid gap-1.5 rounded-lg border border-border bg-muted/30 p-2.5', !task.keep && 'opacity-60')}>
      <div className="flex items-center gap-2">
        <KeepBox keep={task.keep} onChange={(keep) => onChange({ keep })} what="this task" />
        <Input value={task.title} onChange={(event) => onChange({ title: event.target.value })} maxLength={500} aria-label="Title" disabled={!task.keep || busy}
          className="h-auto border-0 bg-transparent px-1 py-0 text-sm font-medium shadow-none focus-visible:ring-0" />
        {task.keep ? <PreviewToggle preview={task.preview} onChange={(on) => onChange({ preview: on })} what="this description" /> : null}
        <button type="button" aria-label="Remove this task" title="Remove this task" disabled={busy} onClick={() => onChange({ keep: false })}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <Trash2 className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {task.keep ? (
        <>
          <MarkdownField value={task.body} onChange={(value) => onChange({ body: value })} ariaLabel="Description" placeholder="Add a description…" minHeight="3rem" compact preview={task.preview} />
          <div className="flex flex-wrap items-center gap-1.5">
            <EstimateField task={{ estimate_minutes: task.minutes }} onChange={(minutes) => onChange({ minutes })} />
            <input type="date" value={dueAllowed ? task.due : ''} onChange={(event) => onChange({ due: event.target.value })} disabled={!dueAllowed || busy} aria-label="Due date"
              title={dueAllowed ? undefined : 'GitHub issues have no due date.'}
              className={cn(chip, 'rounded-md border border-input bg-background disabled:cursor-not-allowed disabled:opacity-50')} />
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => onChange({ due: today() })} disabled={!dueAllowed || busy || task.due === today()}>Today</Button>
            <RichSelect aria-label="Milestone" value={task.milestone} onValueChange={(milestone) => onChange({ milestone })} className={cn(chip, 'text-muted-foreground')} placeholder="No milestone"
              options={[{ value: '', label: 'No milestone', icon: <Flag /> }, ...milestones.map((mark) => ({ value: mark.id, label: mark.name, description: mark.date, icon: <Flag /> }))]} />
          </div>
        </>
      ) : null}
    </li>
  );
}
