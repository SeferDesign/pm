'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Calendar, CalendarDays, CalendarOff, Check, ChevronDown, CircleAlert, CircleCheck, Handshake, Mail, Moon, Play, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { today } from '../lib/format.js';
import { addDays } from '../lib/schedule.js';
import { dayLabel } from '../lib/plan.js';
import { cn } from '../lib/utils.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuTrigger, Button, Input, Spinner } from '@seferdesign/ui';
import ClientPicker from './workflow/ClientPicker.js';
import DecisionRow from './workflow/DecisionRow.js';
import DraftBox from './workflow/DraftBox.js';
import CopyButton from './CopyButton.js';
import { readPauseDraft, savePauseDraft } from '../lib/pause-draft.js';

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

const returns = [{ days: null, label: 'No date', icon: CalendarOff }, { days: 7, label: '1 week', icon: Calendar }, { days: 14, label: '2 weeks', icon: CalendarDays }, { days: 'pick', label: 'Pick a day', icon: CalendarDays }];

/** When they are back: none, a week or two out, or a day you pick. */
function ReturnDay({ from, to, onChange }) {
  const [picking, setPicking] = useState(false);
  const preset = returns.find((item) => typeof item.days === 'number' && to === addDays(from, item.days));
  const custom = picking || (to && !preset);
  const label = custom ? 'Pick a day' : preset?.label ?? 'No date';
  return (
    <div className="grid gap-1 text-sm"><span className="form-label">Back on</span>
      <div className="flex gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="outline" aria-label={`Back on: ${label}`}>{label} <ChevronDown aria-hidden="true" className="opacity-60" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-40">
            {returns.map((item) => (
              <DropdownMenuItem key={item.label} onSelect={() => { setPicking(item.days === 'pick'); if (item.days !== 'pick') onChange(item.days ? addDays(from, item.days) : ''); }}><item.icon aria-hidden="true" />{item.label}</DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        {custom ? <Input type="date" aria-label="Return day" value={to} min={from} onChange={(event) => onChange(event.target.value)} /> : null}
      </div>
    </div>
  );
}

/** The clients paused or handed off now, each with its return day and Resume. */
function PausedClients({ clients }) {
  const router = useRouter();
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState(null);
  const paused = clients.filter((item) => item.pause);
  if (!paused.length) return null;
  async function resume(client) {
    setBusy(client.slug);
    setProblem(null);
    try {
      await apiFetch(`/workflows/client-pause/${encodeURIComponent(client.slug)}/resume`, { method: 'POST', body: {} });
      router.refresh();
    } catch (failure) {
      setProblem(failure.message);
    }
    setBusy(null);
  }
  return (
    <section className="grid max-w-2xl gap-1.5" aria-label="Paused">
      <h2 className="text-sm font-medium text-muted-foreground">Paused</h2>
      <ul className="grid gap-1 text-sm">
        {paused.map((client) => (
          <li key={client.slug} className="flex items-center gap-2 rounded-md border border-border px-3 py-1.5">
            <Link href={`/clients/${client.slug}`} className="font-medium hover:underline">{client.name}</Link>
            <span className="text-xs text-muted-foreground">{[client.pause.handed_to, client.pause.ends_on && `Until ${dayLabel(client.pause.ends_on)}`].filter(Boolean).join(', ')}</span>
            <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => resume(client)} disabled={busy === client.slug}>{busy === client.slug ? <Spinner /> : <Play aria-hidden="true" />} Resume</Button>
          </li>
        ))}
      </ul>
      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
    </section>
  );
}

/**
 * Hand off or pause a client: one form (who and when, a decision for every open task, a status note and an away message AI can draft) and a
 * review, whose button applies it all. Nothing is written before that.
 */
export default function ClientPause({ clients, initialClient = '' }) {
  const [reviewing, setReviewing] = useState(false);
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
  const [keptFor, setKeptFor] = useState('');

  // What was typed and not applied comes back with its client.
  const choose = useCallback((next) => {
    const kept = (next && readPauseDraft(next)) || {};
    setSlug(next);
    setLoadedFor('');
    setKind(kept.kind ?? 'away');
    setFrom(kept.from >= today() ? kept.from : today());
    setTo(kept.to >= today() ? kept.to : '');
    setHandedTo(kept.handedTo ?? '');
    setPicks(kept.picks ?? {});
    setNoteTitle(kept.noteTitle ?? '');
    setNote(kept.note ?? '');
    setAway(kept.away ?? { subject: '', body: '' });
    setKeptFor(next);
  }, []);
  useEffect(() => { if (initialClient) choose(initialClient); }, [initialClient, choose]);
  useEffect(() => {
    if (!keptFor || done) return;
    const worth = handedTo || to || noteTitle || note || away.subject || away.body || Object.values(picks).some((item) => item.action !== 'leave');
    savePauseDraft(keptFor, worth ? { kind, from, to, handedTo, picks, noteTitle, note, away } : null);
  }, [keptFor, done, kind, from, to, handedTo, picks, noteTitle, note, away]);

  const client = clients.find((item) => item.slug === slug);
  const key = `${slug}|${from}|${to}`;
  const tasks = useMemo(() => (list ? groups.flatMap((group) => list.tasks[group.key].map((task) => ({ ...task, group: group.key }))) : []), [list]);

  // Read what is open once a client is chosen (again when who or when changed). Reading changes nothing.
  useEffect(() => {
    if (!slug || !from || loadedFor === key) return undefined;
    let live = true;
    setList(null);
    setProblem(null);
    apiFetch(`/workflows/client-pause/${encodeURIComponent(slug)}?from=${from}${to ? `&to=${to}` : ''}`)
      .then((found) => {
        if (!live) return;
        const listed = new Set(groups.flatMap((group) => found.tasks[group.key].map((task) => String(task.id))));
        setList(found);
        setLoadedFor(key);
        setPicks((now) => Object.fromEntries(Object.entries(now).filter(([id]) => listed.has(id))));
      })
      .catch((failure) => live && setProblem(failure.message));
    return () => { live = false; };
  }, [slug, from, to, key, loadedFor]);

  const backDay = to ? addDays(to, 1) : addDays(from, 1);
  const pick = (id, action) => setPicks((now) => ({ ...now, [id]: { action, until: action === 'snooze' ? now[id]?.until || backDay : action === 'hand_over' ? now[id]?.until || to || '' : '' } }));
  const pickAll = (group, action) => setPicks((now) => ({ ...now, ...Object.fromEntries(list.tasks[group].map((task) => [task.id, { action, until: action === 'snooze' ? backDay : action === 'hand_over' ? to || '' : '' }])) }));
  const actionOf = (id) => picks[id]?.action ?? 'leave';
  const decisions = tasks.map((task) => ({ task_id: task.id, action: actionOf(task.id), ...(picks[task.id]?.until && { until: picks[task.id].until }) }));
  const changes = decisions.filter((item) => item.action !== 'leave');
  const count = (action) => decisions.filter((item) => item.action === action).length;
  const draftBody = (purpose) => ({ purpose, kind, from, ...(to && { to }), ...(handedTo.trim() && { handed_to: handedTo.trim() }), decisions });
  const ready = Boolean(client && from && (!to || to >= from) && (kind !== 'handoff' || handedTo.trim()) && loadedFor === key);

  const apply = useCallback(async () => {
    setApplying(true);
    setProblem(null);
    try {
      const answer = await apiFetch(`/workflows/client-pause/${encodeURIComponent(slug)}/apply`, { method: 'POST', body: {
        kind, from, ...(to && { to }), ...(handedTo.trim() && { handed_to: handedTo.trim() }), decisions: changes, confirm_drops: confirmDrops, set_status: setStatus,
        ...(saveNote && note.trim() && { note: { title: noteTitle.trim() || `${client.name}: status note`, content: note } })
      } });
      setDone(answer);
      savePauseDraft(slug, null);
    } catch (failure) {
      setProblem(failure.message);
    }
    setApplying(false);
  }, [slug, kind, from, to, handedTo, changes, confirmDrops, setStatus, saveNote, note, noteTitle, client]);

  // ⌘↩ goes forward: Review, then Apply.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || done || event.defaultPrevented || event.repeat) return;
      event.preventDefault();
      if (!reviewing) { if (ready) setReviewing(true); }
      else if (!applying && !(count('drop') > 0 && !confirmDrops)) apply();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  if (done) {
    const failed = done.results.filter((item) => !item.ok);
    return (
      <div className="grid max-w-2xl gap-3" data-testid="pause-done">
        <p className="flex items-center gap-2 text-sm"><CircleCheck className="size-4 text-primary" aria-hidden="true" />
          {client.name} is {setStatus ? 'paused' : 'handed off'}{to ? ` until ${dayLabel(to)}` : ''}. {done.results.length - failed.length} of {done.results.length} task{done.results.length === 1 ? '' : 's'} changed{done.note ? '; the status note is saved on the client' : ''}.</p>
        {failed.map((item) => <p key={item.task_id} className="flex items-start gap-2 text-sm text-danger"><CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />Task {item.task_id}: {item.error}</p>)}
        {away.body.trim() ? (
          <section className="grid gap-2 rounded-md border border-border bg-card p-3 text-sm" aria-label="Away message">
            {away.subject ? <p className="font-medium">{away.subject}</p> : null}
            <p className="whitespace-pre-wrap">{away.body}</p>
            <div className="flex flex-wrap gap-2">
              <CopyButton text={away.subject ? `Subject: ${away.subject}\n\n${away.body}` : away.body} label="Copy" />
              <Button asChild variant="outline" size="sm"><a href={`mailto:?subject=${encodeURIComponent(away.subject)}&body=${encodeURIComponent(away.body)}`}><Mail aria-hidden="true" /> Open in Mail</a></Button>
            </div>
          </section>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href={`/clients/${slug}`}>Open {client.name}</Link></Button>
          {done.note ? <Button asChild variant="ghost"><Link href={`/notes/${done.note.id}`}>Open the note</Link></Button> : null}
        </div>
      </div>
    );
  }

  const problemLine = problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null;

  if (reviewing) {
    return (
      <div className="grid max-w-2xl gap-3">
        <p className="text-sm"><span className="font-medium">{client.name}</span> from {dayLabel(from)}{to ? ` to ${dayLabel(to)}` : ''}{handedTo.trim() ? `, covered by ${handedTo.trim()}` : ''}.</p>
        {changes.length ? (
          <ul className="grid gap-1 text-sm">{changes.map((item) => <li key={item.task_id} className="rounded-md border border-border bg-card px-3 py-1.5"><span className="font-medium">{tasks.find((task) => task.id === item.task_id)?.title}</span><span className="block text-xs text-muted-foreground">{decisionText(item, handedTo.trim())}</span></li>)}</ul>
        ) : <p className="text-sm text-muted-foreground">No tasks change.</p>}
        {count('drop') ? (
          <label className="flex items-start gap-2 text-sm text-danger"><input type="checkbox" className="mt-1" checked={confirmDrops} onChange={(event) => setConfirmDrops(event.target.checked)} />
            Close {count('drop')} task{count('drop') === 1 ? '' : 's'} at their source (GitHub: as not planned)</label>
        ) : null}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={setStatus} onChange={(event) => setSetStatus(event.target.checked)} /> Set {client.name} to Paused{to ? ` until ${dayLabel(to)}` : ''}</label>
        {problemLine}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setReviewing(false)} disabled={applying}>Back</Button>
          <Button type="button" onClick={apply} disabled={applying || (count('drop') > 0 && !confirmDrops)}>
            {applying ? <Spinner /> : null}{applying ? 'Applying…' : changes.length ? `Apply ${changes.length} change${changes.length === 1 ? '' : 's'}` : 'Apply'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form className="grid max-w-2xl gap-6" onSubmit={(event) => { event.preventDefault(); if (ready) setReviewing(true); }}>
      <div className="grid gap-4">
        <div className="grid gap-1 text-sm"><span className="form-label">Client</span><ClientPicker clients={clients.filter((item) => item.status !== 'done')} value={slug} onChange={choose} /></div>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Kind">
          {kinds.map((item) => (
            <button key={item.key} type="button" role="radio" aria-checked={kind === item.key} onClick={() => setKind(item.key)}
              className={cn('rounded-md border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', kind === item.key ? 'border-primary/45 bg-primary/10 font-medium' : 'border-border text-muted-foreground hover:text-foreground')}>{item.label}</button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm"><span className="form-label">From</span><Input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setLoadedFor(''); }} required /></label>
          <ReturnDay key={slug} from={from} to={to} onChange={(day) => { setTo(day); setLoadedFor(''); }} />
        </div>
        <label className="grid gap-1 text-sm"><span className="form-label">Covered by</span>
          <Input value={handedTo} onChange={(event) => setHandedTo(event.target.value)} maxLength={120} required={kind === 'handoff'} />
        </label>
        {client?.status === 'paused' ? <p className="text-sm text-muted-foreground">{client.name} is already paused.</p> : null}
      </div>

      {!client ? <PausedClients clients={clients} /> : null}

      {client ? (
        <>
          {!list && !problem ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Loading tasks…</p> : null}
          {list ? groups.map((group) => (list.tasks[group.key].length ? (
            <section key={group.key} className="grid gap-2" aria-label={group.title}>
              <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-medium text-muted-foreground">{group.title}</h2>
                <GroupChoice label={group.title} handOver={Boolean(handedTo.trim())} onPick={(action) => pickAll(group.key, action)} /></div>
              <ul className="grid gap-1.5">
                {list.tasks[group.key].map((task) => {
                  const action = actionOf(task.id);
                  return (
                    <DecisionRow key={task.id} choices={choiceList(Boolean(handedTo.trim()))} value={action} onChange={(next) => pick(task.id, next)} tone={action === 'drop' ? 'danger' : undefined}
                      detail={task.hold === 'waiting' ? `Waiting on ${task.hold_note || 'someone'}${task.follow_up_on ? `, follow up ${dayLabel(task.follow_up_on)}` : ''}` : task.planned_for || task.due_date ? `For ${dayLabel(task.planned_for || task.due_date)}` : undefined}>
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
          {list && !tasks.length ? <p className="text-sm text-muted-foreground">No open tasks.</p> : null}
          {list?.tasks.truncated ? <p className="text-sm text-muted-foreground">Not every open task is listed.</p> : null}
          {list?.events.length ? (
            <section className="grid gap-1.5" aria-label="Meetings">
              <h2 className="text-sm font-medium text-muted-foreground" title="Matched by name">Meetings</h2>
              <ul className="grid gap-1 text-sm">{list.events.map((event) => <li key={event.key} className="rounded-md border border-border px-3 py-1.5">{event.title} <span className="text-xs text-muted-foreground">{dayLabel(event.days[0])}</span></li>)}</ul>
            </section>
          ) : null}

          <div className="grid gap-3">
            <DraftBox label="Status note" path={`/workflows/client-pause/${encodeURIComponent(slug)}/draft`} body={draftBody('handoff-note')} value={note} onChange={setNote} />
            {note.trim() ? (
              <>
                <label className="grid gap-1 text-sm"><span className="form-label">Note title</span><Input value={noteTitle} onChange={(event) => setNoteTitle(event.target.value)} maxLength={120} placeholder={`${client.name}: status note`} /></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={saveNote} onChange={(event) => setSaveNote(event.target.checked)} /> Save as a note on {client.name}</label>
              </>
            ) : null}
          </div>
          <DraftBox label="Away message" subject path={`/workflows/client-pause/${encodeURIComponent(slug)}/draft`} body={draftBody('away-message')} value={away.body} onChange={(body) => setAway((now) => ({ ...now, body }))}
            subjectValue={away.subject} onSubjectChange={(subject) => setAway((now) => ({ ...now, subject }))} rows={5} />
        </>
      ) : null}
      {problemLine}
      <div><Button type="submit" disabled={!ready}>Review</Button></div>
    </form>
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
      <p className="text-sm">{client.name} {pause.kind === 'handoff' ? `was handed to ${pause.handed_to}` : pause.kind === 'away' ? 'is away' : 'is paused'} from {dayLabel(pause.starts_on)}{pause.ends_on ? ` until ${dayLabel(pause.ends_on)}` : ''}. Resume to plan it again.</p>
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
