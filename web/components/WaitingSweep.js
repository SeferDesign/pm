'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Check, CheckCheck, ChevronLeft, ChevronRight, CircleX, ExternalLink, Hourglass, Mail, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { canChangeStatus, dayWord, formatDate, heldFor, plural, sourceLabels, timeAgo, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { daysOver, defaultFollowUp, dueFollowUps, sweepRecap } from '../lib/sweep.js';
import { Excerpt } from './DecisionMode.js';
import LazyMarkdown from './LazyMarkdown.js';
import CopyButton from './CopyButton.js';
import { ClientPill, ProjectPill } from './EntityPills.js';
import SnoozeMenu from './SnoozeMenu.js';
import { HoldBadge, SourceBadge, useTaskChange } from './TaskList.js';
import { Badge, Button, Input, Kbd, Textarea, Dialog, DialogContent, DialogDescription, DialogTitle, ProgressBar } from '@seferdesign/ui';

// The actions as a grid of equal buttons, numbered ⌘1, ⌘2… by the same CSS counter Decision mode uses.
const actions = 'decision-actions grid grid-cols-2 gap-2 [&>*]:w-full [&>*]:justify-start';
const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const lateText = (days) => (days <= 0 ? 'Follow-up is today' : days === 1 ? 'Follow-up was yesterday' : `Follow-up was ${days} days ago`);

/** Nudge: the AI's draft of a chaser to whoever the task waits on, to edit and copy, and the day to follow up next. */
function NudgePanel({ task, onWait }) {
  const now = today();
  const [phase, setPhase] = useState('drafting');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState(null);
  const [day, setDay] = useState(defaultFollowUp(now));
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const draftBox = useRef(null);
  useEffect(() => { if (phase === 'ready') draftBox.current?.focus(); }, [phase]);
  const round = useRef(0);
  const quick = [['Tomorrow', addDays(now, 1)], ['In 3 days', defaultFollowUp(now)], ['Next Monday', nextMonday(now)], ['In a week', addDays(now, 7)]];

  async function draft() {
    const mine = round.current + 1;
    round.current = mine;
    setPhase('drafting');
    setNote(null);
    const stale = () => !alive.current || round.current !== mine;
    try {
      let answer = await apiFetch(`/tasks/${task.id}/nudge`, { method: 'POST', body: { today: now } });
      const started = Date.now();
      while (answer.status !== 'done') {
        if (stale()) return;
        if (Date.now() - started > giveUpAfter) {
          setNote('No answer from AI yet. Is the Mac helper running? Write it yourself or draft again.');
          setPhase('ready');
          return;
        }
        await pause(pollEvery);
        if (stale()) return;
        answer = await apiFetch(`/tasks/nudges/${answer.id}`);
      }
      if (stale()) return;
      setMessage(answer.message || '');
      setNote(answer.note || null);
      setPhase('ready');
    } catch (failure) {
      if (stale()) return;
      setNote(failure.message);
      setPhase('ready');
    }
  }

  useEffect(() => {
    alive.current = true;
    draft();
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function copyAndWait() {
    try {
      await navigator.clipboard.writeText(message);
    } catch (failure) {
      toast.error('Could not copy', { description: failure.message });
      return;
    }
    setBusy(true);
    const worked = await onWait(day);
    if (!worked) setBusy(false);
  }

  return (
    <div className="grid gap-3 rounded-md border border-border bg-muted/30 p-3" role="presentation"
      onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !busy && phase === 'ready' && message.trim() && day) { event.preventDefault(); copyAndWait(); } }}>
      <label className="grid gap-1.5 text-sm font-medium">
        {task.hold_note ? `Message to ${task.hold_note}` : 'Message'}
        <Textarea ref={draftBox} value={phase === 'drafting' ? '' : message} onChange={(event) => setMessage(event.target.value)} rows={7} disabled={phase === 'drafting'}
          placeholder={phase === 'drafting' ? 'The AI is writing a draft…' : 'Write the message'} aria-busy={phase === 'drafting'} />
      </label>
      {note ? <p className="text-sm text-muted-foreground" role="status">{note}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={draft} disabled={phase === 'drafting'}><RefreshCw aria-hidden="true" /> Draft again</Button>
        <CopyButton text={message} />
        {message.trim() ? <Button asChild size="sm" variant="outline"><a href={`mailto:?subject=${encodeURIComponent(task.title)}&body=${encodeURIComponent(message)}`}><Mail aria-hidden="true" /> Open in Mail</a></Button> : null}
      </div>
      <div className="grid gap-1.5">
        <label htmlFor="sweep-follow-up-day" className="text-sm font-medium">Follow up again on</label>
        <div className="flex flex-wrap items-center gap-2">
          {quick.map(([label, value]) => (
            <Button key={label} type="button" size="sm" variant={day === value ? 'default' : 'outline'} onClick={() => setDay(value)}>{label}</Button>
          ))}
          <Input id="sweep-follow-up-day" type="date" value={day} min={addDays(now, 1)} onChange={(event) => event.target.value && setDay(event.target.value)} className="w-40" />
        </div>
      </div>
      <div><Button type="button" disabled={busy || phase === 'drafting' || !message.trim() || !day} onClick={copyAndWait}><Send aria-hidden="true" /> Copy &amp; wait again</Button></div>
    </div>
  );
}

/** The newest comment on the task, read from its source: the reply itself, not only that there is one. */
function LatestComment({ id }) {
  const [comment, setComment] = useState(null);
  useEffect(() => {
    let alive = true;
    apiFetch(`/tasks/${id}/comments`).then((found) => alive && setComment(found.at(-1) ?? null)).catch(() => {});
    return () => { alive = false; };
  }, [id]);
  if (!comment?.body?.trim()) return null;
  return (
    <figure className="grid gap-1 rounded-md border border-border bg-card px-3 py-2 text-sm" aria-label="Latest comment">
      <figcaption className="text-xs text-muted-foreground">{[comment.author, comment.created_at && timeAgo(comment.created_at)].filter(Boolean).join(', ')}</figcaption>
      <div className="max-h-40 overflow-y-auto"><LazyMarkdown taskChips={false}>{comment.body}</LazyMarkdown></div>
    </figure>
  );
}

/** Puts a task back to waiting as it was, after Resolve, Snooze or Drop. */
async function waitAsBefore(before, outcome) {
  if (outcome === 'dropped') await apiFetch(`/tasks/${before.id}`, { method: 'PATCH', body: { status: 'open' } });
  await apiFetch(`/tasks/${before.id}`, { method: 'PATCH', body: {
    status: 'waiting', ...(before.hold_note && { waiting_on: before.hold_note }), follow_up_on: before.follow_up_on, ...(before.hold_since && { waiting_since: before.hold_since })
  } });
}

/** One waiting task and what to do about it. `onDone(outcome)` moves on, counting what was done. */
function SweepCard({ task, onDone }) {
  const { current, change } = useTaskChange(task);
  const [nudging, setNudging] = useState(false);
  const [dropping, setDropping] = useState(false);
  const days = daysOver(current, today());
  const changeable = canChangeStatus(current);
  const where = sourceLabels[current.source] || current.source;

  const waitAgain = async (day, outcome) => {
    const worked = await change({ wait_again: true, follow_up_on: day }, { undoable: false });
    if (worked) { if (outcome === 'nudged') toast.success(`Waiting again. Follow up ${formatDate(day)}`); onDone(outcome); }
    return worked;
  };
  const resolve = async () => { if (await change({ status: 'in_progress' }, { undoable: false })) onDone('resolved'); };
  const drop = async () => {
    setDropping(false);
    if (await change({ status: 'dropped' }, { undoable: false })) onDone('dropped');
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <Badge variant="outline" className="w-fit gap-1 px-1.5 py-0 text-[11px] font-normal text-muted-foreground"><Hourglass className="size-3" aria-hidden="true" />{lateText(days)}</Badge>
        <div className="flex items-start gap-2">
          <Link href={`/tasks/${current.id}`} className="text-xl font-semibold leading-snug hover:underline">{current.title}</Link>
          <Button asChild variant="ghost" size="icon" className="ml-auto size-7 shrink-0 text-muted-foreground"><Link href={`/tasks/${current.id}`} aria-label="Open the task" title="Open the task"><ExternalLink aria-hidden="true" /></Link></Button>
        </div>
        <div className="task-meta">
          {current.client_slug ? <ClientPill slug={current.client_slug} name={current.client_name} task={current} /> : null}
          {current.project_id ? <ProjectPill id={current.project_id} name={current.project_name} /> : null}
          <SourceBadge task={current} />
          <HoldBadge task={current} />
          {heldFor(current) ? <span>Waiting {heldFor(current)}</span> : null}
          {current.new_reply ? <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[11px] font-normal text-success">They replied</Badge> : null}
        </div>
      </div>
      <Excerpt id={current.id} />
      <LatestComment id={current.id} />
      <div className={actions} role="group" aria-label="What to do">
        <Button type="button" variant="outline" aria-expanded={nudging} onClick={() => setNudging(true)}><Send aria-hidden="true" /> Nudge</Button>
        <SnoozeMenu task={current} labeled timeless onSnooze={(day) => day && waitAgain(day, 'snoozed')} />
        <Button type="button" variant="outline" className="border-success/60 text-success hover:bg-success hover:text-background" disabled={!changeable}
          title={changeable ? 'No longer waiting: back to active' : `pm only reads ${where} tasks`} onClick={resolve}><CheckCheck aria-hidden="true" /> Resolve</Button>
        <Button type="button" variant="outline" disabled={!changeable} title={changeable ? `Close as not planned at ${where}` : `pm only reads ${where} tasks`} onClick={() => setDropping(true)}><CircleX aria-hidden="true" /> Drop</Button>
      </div>
      {nudging ? <NudgePanel task={current} onWait={(day) => waitAgain(day, 'nudged')} /> : null}
      <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">Nudge and Snooze send nothing and don’t change {where}.</p>
        <Button type="button" variant="ghost" size="sm" data-sweep-skip onClick={() => onDone('skipped')} title="Leave it for now (⌘→)"><Kbd>⌘→</Kbd> Skip<ChevronRight aria-hidden="true" /></Button>
      </div>
      <Dialog open={dropping} onOpenChange={setDropping}>
        <DialogContent>
          <DialogTitle>Drop this task?</DialogTitle>
          <DialogDescription>{current.title} will be closed as not planned in {where}, and no longer waited on.</DialogDescription>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDropping(false)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={drop}><CircleX aria-hidden="true" /> Drop task</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const empty = { nudged: 0, snoozed: 0, resolved: 0, dropped: 0, skipped: 0 };
const undone = { snoozed: 'Snoozed', resolved: 'Resolved', dropped: 'Dropped' };

/**
 * The Waiting-on sweep: the waiting tasks whose follow-up day has come, one at a time (the longest overdue first), each with Nudge, Snooze,
 * Resolve and Drop, ending in a one-line recap. The list is taken when the page opens, so acting on one does not reshuffle the rest. With
 * none due, the next ones are listed, and choosing one nudges it early.
 */
export default function WaitingSweep({ tasks }) {
  const router = useRouter();
  const [items, setItems] = useState(() => dueFollowUps(tasks, today()));
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState({});
  const total = items.length;
  const front = items[index];
  const finished = index >= total;
  const counts = Object.values(outcomes).reduce((sum, outcome) => ({ ...sum, [outcome]: sum[outcome] + 1 }), empty);

  const back = () => setIndex((previous) => Math.max(previous - 1, 0));

  const done = (outcome) => {
    const at = index;
    const before = front;
    setOutcomes((previous) => ({ ...previous, [at]: outcome }));
    setIndex(at + 1);
    if (!undone[outcome]) return;
    toast.success(undone[outcome], { action: { label: 'Undo', onClick: async () => {
      try {
        await waitAsBefore(before, outcome);
        setOutcomes(({ [at]: gone, ...rest }) => rest);
        setIndex(at);
        router.refresh();
      } catch (error) {
        toast.error('Could not undo', { description: error.message });
      }
    } } });
  };

  // ⌘1 to ⌘4 press the actions in the order listed, ⌘→ skips; Ctrl does the same off the Mac. Not while typing.
  useEffect(() => {
    function keys(event) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"], [role="menu"], [role="dialog"]')) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); document.querySelector('[data-sweep-skip]')?.click(); return; }
      if (event.key === 'ArrowLeft') { event.preventDefault(); document.querySelector('[data-sweep-back]')?.click(); return; }
      if (!/^[1-9]$/.test(event.key)) return;
      const action = document.querySelector('.decision-actions')?.children[Number(event.key) - 1];
      if (!action || action.disabled) return;
      event.preventDefault();
      if (action.getAttribute('aria-haspopup') === 'menu') {
        action.focus();
        action.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      } else action.click();
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  if (!total) {
    const waiting = (tasks || []).filter((task) => task.hold === 'waiting' && !task.snoozed && task.state !== 'done');
    const upcoming = waiting.filter((task) => task.follow_up_on).sort((left, right) => left.follow_up_on.localeCompare(right.follow_up_on)).slice(0, 5);
    return (
      <div className="grid max-w-2xl justify-items-start gap-3 py-2">
        <p className="text-lg font-medium">No follow-ups are due</p>
        {upcoming.length ? (
          <ul className="grid w-full gap-1 text-sm">
            {upcoming.map((task) => (
              <li key={task.id}>
                <button type="button" onClick={() => setItems([task])} className="flex w-full gap-3 rounded-md border border-border px-3 py-1.5 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  <span className="min-w-0 flex-1 truncate">{task.title}</span>
                  <span className="text-xs text-muted-foreground">{dayWord(task.follow_up_on)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {waiting.length ? <Button asChild variant="outline" size="sm"><Link href="/tasks?state=waiting"><Hourglass aria-hidden="true" /> See what is waiting</Link></Button> : null}
      </div>
    );
  }

  return (
    <div className="grid max-w-2xl gap-4">
      <div className="grid gap-1">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground" aria-live="polite">{finished ? `${plural(total, 'follow-up')} swept.` : `${index + 1} of ${total}`}</p>
          {index > 0 ? <Button type="button" variant="ghost" size="sm" data-sweep-back onClick={back} title="Back (⌘←)"><ChevronLeft aria-hidden="true" /> Back</Button> : null}
        </div>
        <ProgressBar size="sm" tone="success" value={index / total} label="Swept" valueText={`${index} of ${total}`} />
      </div>
      {front ? (
        <div className="rounded-lg border border-border p-4 sm:p-5" key={front.id}><SweepCard task={front} onDone={done} /></div>
      ) : (
        <div className="grid justify-items-start gap-3 rounded-lg border border-border p-4 sm:p-5">
          <p className="text-lg font-medium" role="status">{sweepRecap(counts)}</p>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={sweepRecap(counts)} label="Copy recap" />
            <Button asChild variant="outline" size="sm"><Link href="/attention"><Check aria-hidden="true" /> Back to Needs Me</Link></Button>
            <Button asChild variant="outline" size="sm"><Link href="/">Today</Link></Button>
          </div>
        </div>
      )}
    </div>
  );
}
