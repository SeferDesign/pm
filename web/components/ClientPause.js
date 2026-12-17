'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, CircleAlert, CircleCheck, Handshake, Moon, Play, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import { addDays } from '../lib/schedule.js';
import { dayLabel } from '../lib/plan.js';
import { cn } from '../lib/utils.js';
import { Button } from './ui/button.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger } from './ui/dropdown-menu.js';
import { Input } from './ui/input.js';
import { Spinner } from './ui/spinner.js';
import ClientPicker from './workflow/ClientPicker.js';
import DecisionRow from './workflow/DecisionRow.js';
import DraftBox from './workflow/DraftBox.js';
import WorkflowSteps from './workflow/WorkflowSteps.js';

const steps = [{ key: 'who', title: 'Who and when' }, { key: 'tasks', title: 'Everything open' }, { key: 'note', title: 'Status note' }, { key: 'away', title: 'Away message' }, { key: 'review', title: 'Review and apply' }];
const kinds = [{ key: 'away', label: 'Away for a while' }, { key: 'handoff', label: 'Hand over to someone' }, { key: 'pause', label: 'Pause the client' }];
const choiceList = (handOver) => [[{ key: 'leave', label: 'Leave as it is', icon: Check }, { key: 'snooze', label: 'Set aside until…', icon: Moon }, ...(handOver ? [{ key: 'hand_over', label: 'Hand over', icon: Handshake }] : [])], [{ key: 'drop', label: 'Drop', icon: Trash2, danger: true }]];
const groups = [{ key: 'open', title: 'Open' }, { key: 'waiting', title: 'Waiting on someone' }, { key: 'in_review', title: 'In review' }];

const decisionText = (item, handedTo) => ({
  leave: 'Left as it is', snooze: `Set aside until ${dayLabel(item.until)}`, hand_over: `Handed to ${handedTo}${item.until ? `, follow up ${dayLabel(item.until)}` : ''}`, drop: 'Dropped (closed at its source)'
})[item.action];

/** A menu that sets every task of a group the same way. */
function GroupChoice({ label, onPick, handOver }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="sm" aria-label={`Set all: ${label}`}>Set all <ChevronDown aria-hidden="true" className="opacity-60" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuGroups groups={choiceList(handOver).map((group) => group.map((choice) => (
          <DropdownMenuItem key={choice.key} onSelect={() => onPick(choice.key)} className={choice.danger ? 'text-danger' : undefined}><choice.icon aria-hidden="true" />{choice.label}</DropdownMenuItem>
        )))} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Hand off or pause a client: who and when, a decision for every open task (leave, set aside until a day, hand over, drop), a status note and an
 * away message AI can draft, then one step that applies it all. Nothing is written before that step.
 */
export default function ClientPause({ clients, initialClient = '' }) {
  const [step, setStep] = useState('who');
  const [reached, setReached] = useState('who');
  const [slug, setSlug] = useState(initialClient);
  const [kind, setKind] = useState('away');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState('');
  const [handedTo, setHandedTo] = useState('');
  const [list, setList] = useState(null);
  const [loadedFor, setLoadedFor] = useState('');
  const [picks, setPicks] = useState({});
  const [problem, setProblem] = useState(null);
  const [noteTitle, setNoteTitle] = useState('');
  const [note, setNote] = useState('');
  const [saveNote, setSaveNote] = useState(true);
  const [away, setAway] = useState({ subject: '', body: '' });
  const [confirmDrops, setConfirmDrops] = useState(false);
  const [setStatus, setSetStatus] = useState(true);
  const [applying, setApplying] = useState(false);
  const [done, setDone] = useState(null);

  const client = clients.find((item) => item.slug === slug);
  const key = `${slug}|${from}|${to}`;
  const go = (next) => { setStep(next); setReached((now) => (steps.findIndex((item) => item.key === next) > steps.findIndex((item) => item.key === now) ? next : now)); };
  const tasks = useMemo(() => (list ? groups.flatMap((group) => list.tasks[group.key].map((task) => ({ ...task, group: group.key }))) : []), [list]);

  // Read what is open when the tasks step is opened (again when who or when changed). Reading changes nothing.
  useEffect(() => {
    if (step !== 'tasks' || !slug || loadedFor === key) return undefined;
    let live = true;
    setList(null);
    apiFetch(`/workflows/client-pause/${encodeURIComponent(slug)}?from=${from}${to ? `&to=${to}` : ''}`)
      .then((found) => { if (live) { setList(found); setLoadedFor(key); setPicks({}); } })
      .catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [step, slug, from, to, key, loadedFor]);

  const backDay = to ? addDays(to, 1) : addDays(from, 1);
  const pick = (id, action) => setPicks((now) => ({ ...now, [id]: { action, until: action === 'snooze' ? now[id]?.until || backDay : action === 'hand_over' ? now[id]?.until || to || '' : '' } }));
  const pickAll = (group, action) => setPicks((now) => ({ ...now, ...Object.fromEntries(list.tasks[group].map((task) => [task.id, { action, until: action === 'snooze' ? backDay : action === 'hand_over' ? to || '' : '' }])) }));
  const actionOf = (id) => picks[id]?.action ?? 'leave';
  const decisions = tasks.map((task) => ({ task_id: task.id, action: actionOf(task.id), ...(picks[task.id]?.until && { until: picks[task.id].until }) }));
  const changes = decisions.filter((item) => item.action !== 'leave');
  const count = (action) => decisions.filter((item) => item.action === action).length;
  const draftBody = (purpose) => ({ purpose, kind, from, ...(to && { to }), ...(handedTo.trim() && { handed_to: handedTo.trim() }), decisions });
  const canGoOn = step === 'who' ? Boolean(client && from && (!to || to >= from) && (kind !== 'handoff' || handedTo.trim())) : true;

  const apply = useCallback(async () => {
    setApplying(true);
    setProblem(null);
    try {
      const answer = await apiFetch(`/workflows/client-pause/${encodeURIComponent(slug)}/apply`, { method: 'POST', body: {
        kind, from, ...(to && { to }), ...(handedTo.trim() && { handed_to: handedTo.trim() }), decisions: changes, confirm_drops: confirmDrops, set_status: setStatus,
        ...(saveNote && note.trim() && { note: { title: noteTitle.trim() || `${client.name}: status note`, content: note } })
      } });
      setDone(answer);
    } catch (failure) {
      setProblem(failure.message);
    }
    setApplying(false);
  }, [slug, kind, from, to, handedTo, changes, confirmDrops, setStatus, saveNote, note, noteTitle, client]);

  if (done) {
    const failed = done.results.filter((item) => !item.ok);
    return (
      <div className="grid max-w-2xl gap-3" data-testid="pause-done">
        <p className="flex items-center gap-2 text-sm"><CircleCheck className="size-4 text-primary" aria-hidden="true" />
          {client.name} is {setStatus ? 'paused' : 'handed off'}{to ? ` until ${dayLabel(to)}` : ''}. {done.results.length - failed.length} of {done.results.length} task{done.results.length === 1 ? '' : 's'} changed{done.note ? '; the status note is saved on the client' : ''}.</p>
        {failed.map((item) => <p key={item.task_id} className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />Task {item.task_id}: {item.error}</p>)}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href={`/clients/${slug}`}>Open {client.name}</Link></Button>
          {done.note ? <Button asChild variant="ghost"><Link href={`/notes/${done.note.id}`}>Open the note</Link></Button> : null}
        </div>
      </div>
    );
  }

  return (
    <WorkflowSteps steps={steps} current={step} reached={reached} onGo={go} canGoOn={canGoOn}
      finish={(
        <Button type="button" onClick={apply} disabled={applying || !client || (count('drop') > 0 && !confirmDrops)}>
          {applying ? <Spinner /> : null}{applying ? 'Applying…' : changes.length ? `Apply ${changes.length} change${changes.length === 1 ? '' : 's'}` : 'Apply'}
        </Button>
      )}>
      {step === 'who' ? (
        <div className="grid max-w-2xl gap-4">
          <div className="grid gap-1 text-sm"><span className="form-label">Client</span><ClientPicker clients={clients.filter((item) => item.status !== 'done')} value={slug} onChange={(next) => { setSlug(next); setLoadedFor(''); }} /></div>
          <div className="grid gap-1.5 text-sm">
            <span id="client-pause-kind" className="form-label">What is it</span>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="client-pause-kind">
              {kinds.map((item) => (
                <button key={item.key} type="button" role="radio" aria-checked={kind === item.key} onClick={() => setKind(item.key)}
                  className={cn('rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', kind === item.key ? 'border-primary/45 bg-primary/10 font-medium' : 'border-border text-muted-foreground hover:text-foreground')}>{item.label}</button>
              ))}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm"><span className="form-label">From</span><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setLoadedFor(''); }} required /></label>
            <label className="grid gap-1 text-sm"><span className="form-label">Back on <span className="font-normal text-muted-foreground">(optional)</span></span><Input type="date" value={to} min={from} onChange={(event) => { setTo(event.target.value); setLoadedFor(''); }} /></label>
          </div>
          <label className="grid gap-1 text-sm">
            <span className="form-label">{kind === 'handoff' ? 'Who takes it' : 'Someone covering'} {kind === 'handoff' ? null : <span className="font-normal text-muted-foreground">(optional; needed to hand tasks over)</span>}</span>
            <Input value={handedTo} onChange={(event) => setHandedTo(event.target.value)} maxLength={120} placeholder="A name, as you would write it" />
          </label>
          {client?.status === 'paused' ? <p className="text-sm text-muted-foreground">{client.name} is already paused.</p> : null}
        </div>
      ) : null}

      {step === 'tasks' ? (
        <div className="grid gap-4">
          <p className="text-sm text-muted-foreground">Decide each one. Nothing changes until the last step. Setting a task aside, or handing it over, is only in pm; dropping closes it at its source.</p>
          {!list ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Reading what is open…</p> : null}
          {list ? groups.map((group) => (list.tasks[group.key].length ? (
            <section key={group.key} className="grid gap-2" aria-label={group.title}>
              <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium text-muted-foreground">{group.title} <span className="font-normal">{list.tasks[group.key].length}</span></h2>
                <GroupChoice label={group.title} handOver={Boolean(handedTo.trim())} onPick={(action) => pickAll(group.key, action)} /></div>
              <ul className="grid gap-1.5">
                {list.tasks[group.key].map((task) => {
                  const action = actionOf(task.id);
                  return (
                    <DecisionRow key={task.id} choices={choiceList(Boolean(handedTo.trim()))} value={action} onChange={(next) => pick(task.id, next)} tone={action === 'drop' ? 'danger' : undefined}
                      detail={task.hold === 'waiting' ? `Waiting on ${task.hold_note || 'someone'}${task.follow_up_on ? ` · follow up ${dayLabel(task.follow_up_on)}` : ''}` : task.planned_for || task.due_date ? `For ${dayLabel(task.planned_for || task.due_date)}` : undefined}>
                      <span className="font-medium">{task.title}</span> <span className="text-xs text-muted-foreground">{task.project_name}</span>
                      {action === 'snooze' || (action === 'hand_over') ? (
                        <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">{action === 'snooze' ? 'Until' : 'Follow up on'}
                          <input type="date" value={picks[task.id]?.until || ''} min={from} onChange={(event) => setPicks((now) => ({ ...now, [task.id]: { ...now[task.id], until: event.target.value } }))}
                            className="h-7 rounded-md border border-input bg-background px-2 text-xs" aria-label={action === 'snooze' ? 'Set aside until' : 'Follow up on'} />
                        </label>
                      ) : null}
                    </DecisionRow>
                  );
                })}
              </ul>
            </section>
          ) : null)) : null}
          {list && !tasks.length ? <p className="text-sm text-muted-foreground">Nothing is open for {client?.name}.</p> : null}
          {list?.tasks.truncated ? <p className="text-sm text-muted-foreground">There are more open tasks than are listed here.</p> : null}
          {list?.events.length ? (
            <section className="grid gap-1.5" aria-label="Meetings">
              <h2 className="text-sm font-medium text-muted-foreground">Meetings that may involve {client.name}</h2>
              <ul className="grid gap-1 text-sm">{list.events.map((event) => <li key={event.key} className="rounded-md border border-border px-3 py-1.5">{event.title} <span className="text-xs text-muted-foreground">{dayLabel(event.days[0])}</span></li>)}</ul>
              <p className="text-xs text-muted-foreground">Matched by name, so only a guess. pm does not change your calendar.</p>
            </section>
          ) : null}
        </div>
      ) : null}

      {step === 'note' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">A status note for whoever covers, or for you when you are back. It is saved as a note on {client?.name} when you apply, if you leave the box ticked.</p>
          <label className="grid gap-1 text-sm"><span className="form-label">Title</span><Input value={noteTitle} onChange={(event) => setNoteTitle(event.target.value)} maxLength={120} placeholder={`${client?.name ?? 'Client'}: status note`} /></label>
          <DraftBox label="Status note" path={`/workflows/client-pause/${encodeURIComponent(slug)}/draft`} body={draftBody('handoff-note')} value={note} onChange={setNote} />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={saveNote} onChange={(event) => setSaveNote(event.target.checked)} /> Save it as a note on {client?.name}</label>
        </div>
      ) : null}

      {step === 'away' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">Optional. A message to the client to say you are away. pm does not send it: copy it into your own mail.</p>
          <DraftBox label="Away message" subject path={`/workflows/client-pause/${encodeURIComponent(slug)}/draft`} body={draftBody('away-message')} value={away.body} onChange={(body) => setAway((now) => ({ ...now, body }))}
            subjectValue={away.subject} onSubjectChange={(subject) => setAway((now) => ({ ...now, subject }))} rows={7} />
        </div>
      ) : null}

      {step === 'review' ? (
        <div className="grid max-w-2xl gap-3">
          <p className="text-sm">{client ? <><span className="font-medium">{client.name}</span> from {dayLabel(from)}{to ? ` to ${dayLabel(to)}` : ''}{handedTo.trim() ? `, covered by ${handedTo.trim()}` : ''}.</> : 'Choose a client first.'}</p>
          {changes.length ? (
            <ul className="grid gap-1 text-sm">{changes.map((item) => <li key={item.task_id} className="rounded-md border border-border bg-card px-3 py-1.5"><span className="font-medium">{tasks.find((task) => task.id === item.task_id)?.title}</span><span className="block text-xs text-muted-foreground">{decisionText(item, handedTo.trim())}</span></li>)}</ul>
          ) : <p className="text-sm text-muted-foreground">No task is changed. Every open task stays as it is.</p>}
          {count('drop') ? (
            <label className="flex items-start gap-2 text-sm text-danger"><input type="checkbox" className="mt-1" checked={confirmDrops} onChange={(event) => setConfirmDrops(event.target.checked)} />
              Close {count('drop')} task{count('drop') === 1 ? '' : 's'} at their source (GitHub: as not planned)</label>
          ) : null}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={setStatus} onChange={(event) => setSetStatus(event.target.checked)} /> Set {client?.name} to Paused, so it is not planned{to ? ` (resume it on ${dayLabel(to)})` : ''}</label>
          <p className="text-sm text-muted-foreground">{saveNote && note.trim() ? 'The status note is saved on the client.' : 'No status note is saved.'}</p>
        </div>
      ) : null}
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
    </WorkflowSteps>
  );
}

/** The open pause of a client: what it is, what it changed, and **Resume**. Dropped tasks can be opened again. */
export function ResumePanel({ client, pause }) {
  const [reopen, setReopen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const dropped = pause.decisions.filter((item) => item.action === 'drop');

  async function resume() {
    setBusy(true);
    setProblem(null);
    try { setOutcome(await apiFetch(`/workflows/client-pause/${encodeURIComponent(client.slug)}/resume`, { method: 'POST', body: { reopen } })); } catch (failure) { setProblem(failure.message); }
    setBusy(false);
  }

  if (outcome) {
    return (
      <div className="grid max-w-2xl gap-2 text-sm" data-testid="resume-done">
        <p className="flex items-center gap-2"><CircleCheck className="size-4 text-primary" aria-hidden="true" />{client.name} is active again. {outcome.woke.length} task{outcome.woke.length === 1 ? '' : 's'} woken{outcome.reopened.length ? `, ${outcome.reopened.length} opened again` : ''}.</p>
        {outcome.handed_over.length ? <p className="text-muted-foreground">Still handed to {outcome.handed_over[0].handed_to}: {outcome.handed_over.map((item) => item.title).join(', ')}.</p> : null}
        {outcome.skipped.map((item) => <p key={item.task_id} className="text-muted-foreground">{item.title ?? `Task ${item.task_id}`}: {item.why}</p>)}
        <div><Button asChild variant="outline"><Link href={`/clients/${client.slug}`}>Open {client.name}</Link></Button></div>
      </div>
    );
  }
  return (
    <div className="grid max-w-2xl gap-3" data-testid="resume-panel">
      <p className="text-sm">{client.name} {pause.kind === 'handoff' ? `was handed to ${pause.handed_to}` : pause.kind === 'away' ? 'is away' : 'is paused'} from {dayLabel(pause.starts_on)}{pause.ends_on ? ` until ${dayLabel(pause.ends_on)}` : ''}. Resuming plans it again and wakes what this set aside.</p>
      {dropped.length ? (
        <fieldset className="grid gap-1 text-sm"><legend className="form-label">Dropped, open again?</legend>
          {dropped.map((item) => (
            <label key={item.task_id} className="flex items-center gap-2"><input type="checkbox" checked={reopen.includes(item.task_id)} onChange={(event) => setReopen((now) => (event.target.checked ? [...now, item.task_id] : now.filter((id) => id !== item.task_id)))} />{item.title ?? `Task ${item.task_id}`}</label>
          ))}
        </fieldset>
      ) : null}
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
      <div><Button type="button" onClick={resume} disabled={busy}>{busy ? <Spinner /> : <Play aria-hidden="true" />} Resume {client.name}</Button></div>
    </div>
  );
}
