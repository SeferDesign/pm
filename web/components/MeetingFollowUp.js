'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Circle, CircleAlert, CircleCheck, Mail, Plus, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { sourceLabels, today } from '../lib/format.js';
import { destinationKey as keyOf, destinationParts, supportsDueDate } from '../lib/destinations.js';
import { holdBody, newTaskBody, proposalFrom } from '../lib/note-proposals.js';
import { cn } from '../lib/utils.js';
import BrandIcon from './BrandIcon.js';
import Markdown from './Markdown.js';
import MarkdownField, { PreviewToggle } from './MarkdownField.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import DraftBox from './workflow/DraftBox.js';
import WorkflowSteps from './workflow/WorkflowSteps.js';
import { useTaskPlaces } from './workflow/useTaskPlaces.js';

const steps = [{ key: 'notes', title: 'The notes' }, { key: 'items', title: 'Action items' }, { key: 'recap', title: 'Recap email' }, { key: 'review', title: 'Review and create' }];
const chip = 'h-7 w-auto max-w-56 gap-1.5 px-2 text-xs [&_svg]:size-3.5';
const quiet = 'border-transparent bg-transparent text-muted-foreground shadow-none hover:border-input';
const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;
const connected = (project) => Boolean(project.github_repo || project.clickup_targets?.length || project.linear_targets?.length);

/**
 * After a meeting: go through its notes, tick the action items to make into tasks (AI proposes them; every one starts unticked, and none
 * is made until the last step), draft a recap email to copy or open in your mail app (pm sends nothing), then create what you ticked.
 */
export default function MeetingFollowUp({ note, attendees, projects: allProjects, clients, status }) {
  const projects = useMemo(() => allProjects.filter(connected), [allProjects]);
  const [step, setStep] = useState('notes');
  const [reached, setReached] = useState('notes');
  const [phase, setPhase] = useState('asking');
  const [problem, setProblem] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [asked, setAsked] = useState(0);
  const [recap, setRecap] = useState({ subject: '', body: '' });
  const [results, setResults] = useState({});
  const [creating, setCreating] = useState(false);
  const [finished, setFinished] = useState(null);
  const [message, setMessage] = useState(null);

  const places = useTaskPlaces({ enabled: true, projects, preferredProjectId: note.project?.id, tasks, onProblem: setProblem });
  const { projectId, setProjectId, destinations, destination, setDestination, placeOf } = places;
  const colorOf = useMemo(() => Object.fromEntries(clients.map((item) => [item.slug, item.color])), [clients]);

  // Ask AI for the action items as soon as the page opens (it takes a while); it only proposes.
  useEffect(() => {
    let live = true;
    let timer = null;
    setPhase('asking');
    const started = Date.now();
    const poll = async (id) => {
      try {
        const answer = await apiFetch(`/notes/pm/suggestions/${id}`);
        if (!live) return;
        if (answer.status === 'done') {
          // Unticked: nothing becomes a task unless you pick it.
          setTasks((now) => [...now.filter((task) => task.manual), ...answer.tasks.map((task, index) => proposalFrom(task, `ai-${index}`, { keep: false }))]);
          setPhase('ready');
        } else if (answer.status === 'failed' || answer.status === 'expired') {
          setMessage(answer.message || 'AI could not answer');
          setPhase('failed');
        } else if (Date.now() - started > giveUpAfter) {
          setMessage('AI has not answered in four minutes. Is pm agent running on your Mac?');
          setPhase('failed');
        } else timer = setTimeout(() => poll(id), pollEvery);
      } catch (failure) {
        if (live) { setMessage(failure.message); setPhase('failed'); }
      }
    };
    apiFetch(`/workflows/meeting-followup/${note.id}/tasks`, { method: 'POST' })
      .then((made) => live && poll(made.id))
      .catch((failure) => { if (live) { setMessage(failure.message); setPhase('failed'); } });
    return () => { live = false; clearTimeout(timer); };
  }, [note.id, asked]);

  const edit = (id, change) => setTasks((list) => list.map((task) => (task.id === id ? { ...task, ...change } : task)));
  const addByHand = () => setTasks((list) => [...list, { ...proposalFrom({ title: '', body: '' }, `hand-${Date.now()}`, { keep: true }), manual: true }]);
  const kept = tasks.filter((task) => task.keep && task.title.trim());
  const dueAllowed = (task) => { const there = placeOf(task); return there.list === null ? true : supportsDueDate(there.chosen); };
  const go = (key) => { setStep(key); setReached((now) => (steps.findIndex((item) => item.key === key) > steps.findIndex((item) => item.key === now) ? key : now)); };
  const [recapAsked, setRecapAsked] = useState(false);

  const projectOptions = projects.map((item) => ({ value: String(item.id), label: item.name, description: item.client_name, icon: <ColorDot color={colorOf[item.client_slug]} /> }));
  const placeOption = (item) => {
    const { text, kind } = destinationParts(item);
    return { value: keyOf(item), label: text, description: kind, icon: <BrandIcon source={item.source} title={sourceLabels[item.source]} /> };
  };

  const finish = useCallback(async (how, made = 0) => {
    const done = await apiFetch(`/workflows/meeting-followup/${note.id}/finish`, { method: 'POST', body: { status: how, tasks_created: made, recap: recapAsked && Boolean(recap.body.trim()) } });
    setFinished(done.status);
  }, [note.id, recapAsked, recap.body]);

  async function create() {
    setCreating(true);
    setProblem(null);
    let made = Object.values(results).filter((item) => item.ok).length;
    let failed = 0;
    for (const task of kept) {
      if (results[task.id]?.ok) continue;
      const there = placeOf(task);
      try {
        const created = await apiFetch('/tasks', { method: 'POST', body: newTaskBody(task, there.projectId, there.chosen) });
        let hold = null;
        const body = holdBody(task);
        if (body) {
          // A hold that is refused never undoes the task: it is made, and the row says what is left to do.
          try { await apiFetch(`/tasks/${created.id}`, { method: 'PATCH', body }); } catch (failure) { hold = failure.message; }
        }
        made += 1;
        setResults((now) => ({ ...now, [task.id]: { ok: true, taskId: created.id, hold } }));
      } catch (failure) {
        failed += 1;
        setResults((now) => ({ ...now, [task.id]: { ok: false, error: failure.message } }));
      }
    }
    setCreating(false);
    if (failed) { setProblem(`${made} made, ${failed} not. Try the ones that failed again, or leave them out.`); return; }
    await finish('done', made).catch((failure) => setProblem(failure.message));
  }

  const madeTotal = Object.values(results).filter((item) => item.ok).length;
  const mailto = `mailto:?subject=${encodeURIComponent(recap.subject)}&body=${encodeURIComponent(recap.body)}`;

  if (finished) {
    return (
      <div className="grid max-w-2xl gap-3" data-testid="followup-finished">
        <p className="flex items-center gap-2 text-sm"><CircleCheck className="size-4 text-primary" aria-hidden="true" />
          {finished === 'skipped' ? 'Left without a follow-up.' : madeTotal ? `Follow-up done: ${madeTotal} task${madeTotal === 1 ? '' : 's'} created.` : 'Follow-up done.'}</p>
        {Object.values(results).filter((item) => item.ok && item.hold).map((item) => <p key={item.taskId} className="text-sm text-danger">Task {item.taskId} was made, but could not be marked waiting: {item.hold}</p>)}
        <div className="flex gap-2"><Button asChild variant="outline"><Link href={`/notes/${note.id}`}>Back to the note</Link></Button><Button asChild variant="ghost"><Link href="/notes">All notes</Link></Button></div>
      </div>
    );
  }

  return (
    <WorkflowSteps steps={steps} current={step} reached={reached} onGo={go}
      finish={(
        <>
          <Button type="button" onClick={create} disabled={creating || phase === 'asking'}>
            {creating ? 'Creating…' : kept.length ? `Create ${kept.length} task${kept.length === 1 ? '' : 's'}` : 'Finish without tasks'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => finish('skipped').catch((failure) => setProblem(failure.message))} disabled={creating}>Skip the follow-up</Button>
        </>
      )}>
      {step === 'notes' ? (
        <div className="grid gap-3">
          {status === 'done' || status === 'skipped' ? <p className="text-sm text-muted-foreground">You have been through this meeting's follow-up already. Going through it again makes tasks only for what you tick.</p> : null}
          <p className="text-sm text-muted-foreground">Read what was written down. If something is missing, <Link href={`/notes/${note.id}`} className="underline">edit the note</Link> first, then come back and ask again.</p>
          {attendees.length ? <p className="text-sm"><span className="text-muted-foreground">With </span>{attendees.join(', ')}</p> : null}
          <div className="rounded-lg border border-border bg-card p-4"><Markdown>{note.content}</Markdown></div>
        </div>
      ) : null}

      {step === 'items' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">AI suggests action items from the notes. None is ticked: tick the ones to make into tasks. Nothing is created until the last step.</p>
          {phase === 'asking' ? <p className="flex items-center gap-2 py-3 text-sm text-muted-foreground"><Spinner /> Asking AI through pm agent on your Mac…</p> : null}
          {phase === 'failed' ? (
            <div className="grid gap-2"><p className="text-sm text-danger" role="alert">{message}</p>
              <div><Button type="button" variant="outline" size="sm" onClick={() => setAsked((n) => n + 1)}><Sparkles aria-hidden="true" /> Try again</Button></div></div>
          ) : null}
          {phase === 'ready' && !tasks.length ? <p className="text-sm text-muted-foreground">AI found no action items. Add one yourself if the meeting had some.</p> : null}
          <div className="flex flex-wrap items-center gap-1.5">
            <RichSelect aria-label="Project" value={projectId} onValueChange={setProjectId} placeholder="Project" options={projectOptions} className={chip} />
            {destinations && destinations.length > 1 ? (
              <RichSelect aria-label="Create in" value={destination} onValueChange={setDestination} options={destinations.map(placeOption)} className={cn(chip, quiet)} />
            ) : destinations?.length === 1 ? (
              <p className="flex items-center gap-1.5 px-2 text-xs text-muted-foreground"><BrandIcon source={destinations[0].source} title={sourceLabels[destinations[0].source]} className="size-3.5" /> {destinationParts(destinations[0]).text}</p>
            ) : null}
          </div>
          <ul className="grid gap-2">
            {tasks.map((task) => (
              <li key={task.id} className={cn('grid gap-1.5 rounded-lg border border-border bg-muted/30 p-2.5', !task.keep && 'opacity-70')} data-testid="proposal">
                <div className="flex items-center gap-2">
                  <button type="button" role="checkbox" aria-checked={task.keep} aria-label="Make this a task" onClick={() => edit(task.id, { keep: !task.keep })}
                    className={cn('shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', task.keep ? 'text-primary' : 'text-muted-foreground')}>
                    {task.keep ? <CircleCheck className="size-4" aria-hidden="true" /> : <Circle className="size-4" aria-hidden="true" />}
                  </button>
                  <Input value={task.title} onChange={(event) => edit(task.id, { title: event.target.value })} maxLength={500} aria-label="Title" placeholder="What needs doing"
                    className="h-auto border-0 bg-transparent px-1 py-0 text-sm font-medium shadow-none focus-visible:ring-0" />
                  {task.keep ? <PreviewToggle preview={task.preview} onChange={(on) => edit(task.id, { preview: on })} what="this description" /> : null}
                </div>
                {task.keep ? (
                  <>
                    <MarkdownField value={task.body} onChange={(text) => edit(task.id, { body: text })} ariaLabel="Description" placeholder="Add a description…" minHeight="3rem" compact preview={task.preview} />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input type="date" value={dueAllowed(task) ? task.due : ''} onChange={(event) => edit(task.id, { due: event.target.value })} disabled={!dueAllowed(task)} aria-label="Due date"
                        title={dueAllowed(task) ? undefined : 'GitHub issues have no due date.'} className={cn(chip, 'rounded-md border border-input bg-background disabled:cursor-not-allowed disabled:opacity-50')} />
                      <Input value={task.waitingOn} onChange={(event) => edit(task.id, { waitingOn: event.target.value })} aria-label="Waiting on" placeholder="Waiting on…" maxLength={120} className={cn(chip, 'w-40')} />
                      {task.waitingOn.trim() ? (
                        <input type="date" value={task.followUp} min={today()} onChange={(event) => edit(task.id, { followUp: event.target.value })} aria-label="Follow up on" className={cn(chip, 'rounded-md border border-input bg-background')} />
                      ) : null}
                      <label className="flex items-center gap-1.5 px-1 text-xs" title="Make this one in another project, or another place, than the rest">
                        <input type="checkbox" checked={task.custom}
                          onChange={(event) => edit(task.id, event.target.checked ? { custom: true, projectId: task.projectId || projectId, destination: task.destination || destination } : { custom: false })} />
                        Somewhere else
                      </label>
                      {task.custom ? (
                        <>
                          <RichSelect aria-label="Project for this task" value={task.projectId} onValueChange={(next) => edit(task.id, { projectId: next, destination: '' })} placeholder="Project" options={projectOptions} className={chip} />
                          {placeOf(task).list?.length > 1 ? (
                            <RichSelect aria-label="Create this task in" value={placeOf(task).chosen ? keyOf(placeOf(task).chosen) : ''} onValueChange={(next) => edit(task.id, { destination: next })}
                              options={placeOf(task).list.map(placeOption)} className={cn(chip, quiet)} />
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <div><Button type="button" variant="outline" size="sm" onClick={addByHand}><Plus aria-hidden="true" /> Add a task</Button></div>
        </div>
      ) : null}

      {step === 'recap' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Optional. AI drafts a recap of the meeting for you to edit. pm does not send it: copy it, or open it in your mail app.</p>
          {attendees.length ? (
            <p className="flex flex-wrap items-center gap-1.5 text-sm"><span className="text-muted-foreground">For</span>
              {attendees.map((name) => <span key={name} className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-xs">{name}</span>)}</p>
          ) : null}
          <DraftBox label="Recap email" path={`/workflows/meeting-followup/${note.id}/recap`} subject subjectValue={recap.subject} onSubjectChange={(subject) => setRecap((now) => ({ ...now, subject }))}
            value={recap.body} onChange={(body) => { setRecapAsked(true); setRecap((now) => ({ ...now, body })); }}>
            {recap.body.trim() ? <Button asChild variant="outline" size="sm"><a href={mailto}><Mail aria-hidden="true" /> Open in mail</a></Button> : null}
          </DraftBox>
        </div>
      ) : null}

      {step === 'review' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">{kept.length ? 'These tasks are made when you press the button. Nothing else is changed.' : 'No task is ticked, so nothing is created. Finish to mark the follow-up as done.'}</p>
          <ul className="grid gap-1.5">
            {kept.map((task) => {
              const there = placeOf(task);
              const result = results[task.id];
              return (
                <li key={task.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm" data-testid="to-create">
                  {result?.ok ? <CircleCheck className="size-4 text-primary" aria-label="Created" /> : result ? <CircleAlert className="size-4 text-danger" aria-label="Failed" /> : <Circle className="size-4 text-muted-foreground" aria-hidden="true" />}
                  <span className="font-medium">{task.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {projects.find((item) => String(item.id) === String(there.projectId))?.name ?? 'Choose a project'}
                    {task.due ? ` · due ${task.due}` : ''}{task.waitingOn.trim() ? ` · waiting on ${task.waitingOn.trim()}${task.followUp ? ` until ${task.followUp}` : ''}` : ''}
                  </span>
                  {result && !result.ok ? <span className="basis-full text-xs text-danger">{result.error}</span> : null}
                  {result?.ok && result.hold ? <span className="basis-full text-xs text-danger">Made, but not marked waiting: {result.hold}</span> : null}
                  {!there.ready ? <span className="basis-full text-xs text-danger">Choose where this task goes (step 2).</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
    </WorkflowSteps>
  );
}
