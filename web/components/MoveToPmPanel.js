'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRightLeft, Undo2 } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { plural } from '../lib/format.js';
import { Button } from './ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog.js';

const base = (project) => `/projects/${project.id}`;

/** Calls an endpoint that does a few tasks at a time until it says none remain, telling `onStep` how many are left. */
async function inBatches(path, body, onStep) {
  let last = { last: 0 };
  do {
    last = await apiFetch(path, { method: 'POST', body: { ...body, after: last.last } });
    onStep(last);
  } while (last.remaining > 0 && last.done > 0);
  return last;
}

/**
 * Move a project's Linear tasks into pm (SDC-288): the dry run, the move with its progress, what did not come over (with a retry), and undo.
 * The tasks keep their identifiers, threads, plans and notes; the project stops following Linear; each Linear issue is moved to "Moved to pm".
 * `conversion` is the project's newest conversion (null for none).
 */
export default function MoveToPmPanel({ project, conversion }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [tellLinear, setTellLinear] = useState(true);
  const [comment, setComment] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [current, setCurrent] = useState(conversion);
  const converted = current?.status === 'converted';
  // The step that changes Linear only runs again when it has run before, or when the person asks for it (never as a side effect of a retry).
  const linearStarted = Boolean(current?.linear && current.linear.moved + current.linear.failed + current.linear.skipped > 0);
  const follows = Boolean(project.linear_targets?.length);

  async function review() {
    setOpen(true);
    setPlan(null);
    setError(null);
    setOutcome(null);
    setConfirmed(false);
    try {
      setPlan(await apiFetch(`${base(project)}/convert-linear`));
    } catch (failure) {
      setError(failure.message);
    }
  }

  /** The follow-up work of a conversion that is saved: copy comments and pictures, then tell Linear. Each part can be run again for what failed. */
  async function followUp(retry = false, { linear = tellLinear } = {}) {
    const results = {};
    results.content = await inBatches(`${base(project)}/convert-linear/content`, { retry }, (step) => setProgress(`Copying comments and pictures… ${step.remaining} to go`));
    if (linear) results.linear = await inBatches(`${base(project)}/convert-linear/linear`, { retry, comment }, (step) => setProgress(`Moving the Linear issues to “Moved to pm”… ${step.remaining} to go`));
    setProgress(null);
    const last = results.linear?.conversion ?? results.content.conversion;
    setCurrent(last);
    setOutcome({ content: results.content.failed, linear: results.linear?.failed ?? [] });
  }

  async function run() {
    setBusy(true);
    setError(null);
    try {
      setProgress('Moving the tasks…');
      setCurrent(await apiFetch(`${base(project)}/convert-linear`, { method: 'POST', body: { confirm: true } }));
      await followUp(false);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
      setProgress(null);
    }
    setBusy(false);
  }

  async function again() {
    setBusy(true);
    setError(null);
    try {
      await followUp(true, { linear: linearStarted });
      router.refresh();
    } catch (failure) {
      setError(failure.message);
      setProgress(null);
    }
    setBusy(false);
  }

  /** The Linear step on its own, for a move made without it: asked for, never part of a retry. */
  async function tellLinearNow() {
    if (!window.confirm('Move each converted Linear issue to a “Moved to pm” state? This changes Linear: the state is made in the team if it is missing (that needs a workspace admin). Issues already closed are left as they are, and Undo puts the states back.')) return;
    setBusy(true);
    setError(null);
    try {
      const done = await inBatches(`${base(project)}/convert-linear/linear`, { retry: false, comment: false }, (step) => setProgress(`Moving the Linear issues to “Moved to pm”… ${step.remaining} to go`));
      setProgress(null);
      setCurrent(done.conversion);
      setOutcome({ content: [], linear: done.failed });
      router.refresh();
    } catch (failure) {
      setError(failure.message);
      setProgress(null);
    }
    setBusy(false);
  }

  async function undo() {
    if (!window.confirm('Put the tasks back in Linear’s hands? They return to Linear, comments copied into pm are removed, and the Linear issues go back to the state they were in.')) return;
    setBusy(true);
    setError(null);
    try {
      const undone = await apiFetch(`${base(project)}/convert-linear/undo`, { method: 'POST' });
      setCurrent(undone);
      if (undone.restore_failed?.length) setError(`Undone, but Linear would not move back: ${undone.restore_failed.map((item) => item.external_id).join(', ')}.`);
      router.refresh();
    } catch (failure) {
      setError(failure.message);
    }
    setBusy(false);
  }

  if (!follows && !current) return null;
  const content = current?.content;
  const linear = current?.linear;
  const loose = converted && ((content?.pending ?? 0) + (content?.problems ?? 0) + (linear?.failed ?? 0) + (linearStarted ? linear?.pending ?? 0 : 0)) > 0;
  const linearLeft = converted && !linearStarted && (linear?.pending ?? 0) > 0;

  return (
    <section aria-label="Move to pm" className="mb-4 grid gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h2 className="text-sm font-semibold">Linear tasks in pm</h2>
          {converted ? (
            <p className="text-sm text-muted-foreground">
              Moved {plural(current.tasks, 'task')} to pm on {new Date(current.created_at).toLocaleDateString()}. This project no longer follows Linear.
              {' '}Comments and pictures: {content.done} done{content.problems ? `, ${content.problems} with something left` : ''}{content.pending ? `, ${content.pending} to go` : ''}.
              {' '}Linear: {linear.moved} moved to “Moved to pm”{linear.skipped ? `, ${linear.skipped} left (already closed)` : ''}{linear.failed ? `, ${linear.failed} failed` : ''}{linear.pending ? `, ${linear.pending} to go` : ''}.
            </p>
          ) : follows ? (
            <p className="text-sm text-muted-foreground">Keep this project’s tasks in pm instead of Linear. They keep their identifiers, threads, plans and notes. You see what changes before anything does, and it can be undone.</p>
          ) : <p className="text-sm text-muted-foreground">The last move was undone.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {loose ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={again}>{busy ? 'Working…' : 'Finish what is left'}</Button> : null}
          {linearLeft ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={tellLinearNow}>Move the Linear issues…</Button> : null}
          {converted ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={undo}><Undo2 aria-hidden="true" /> Undo</Button> : null}
          {!converted && follows ? <Button type="button" size="sm" variant="outline" onClick={review}><ArrowRightLeft aria-hidden="true" /> Move to pm…</Button> : null}
        </div>
      </div>
      {!open && error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {!open && progress ? <p role="status" className="text-sm text-muted-foreground">{progress}</p> : null}

      <Dialog open={open} onOpenChange={(next) => { if (!busy) setOpen(next); }}>
        <DialogContent>
          <DialogTitle>Move {project.name} to pm</DialogTitle>
          <DialogDescription>Read this through: it is what will change.</DialogDescription>
          {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          {!plan && !error ? <p className="text-sm text-muted-foreground">Asking Linear which numbers it has used…</p> : null}
          {plan && !converted ? (
            <div className="grid gap-3 text-sm">
              <ul className="grid list-disc gap-1 pl-5">
                <li>{plural(plan.tasks.total, 'task')} ({plan.tasks.open} open, {plan.tasks.done} closed) become tasks in pm, with the same identifiers{plan.teams.length ? ` (${plan.teams.map((team) => `${team.key}-…`).join(', ')})` : ''}, threads, plans and notes.</li>
                <li>{plan.tasks.with_comments} of them have comments and {plan.tasks.with_pictures} have pictures in the description: they are copied into pm.</li>
                {plan.relinked.subtasks || plan.relinked.pull_requests ? <li>{plural(plan.relinked.subtasks, 'subtask')} and {plural(plan.relinked.pull_requests, 'pull request')} are pointed at the moved tasks.</li> : null}
                <li>New tasks in this project are numbered {plan.task_key.next}-{Math.max(0, ...plan.teams.filter((team) => team.key === plan.task_key.next).map((team) => team.highest)) + 1} onward, above what Linear used.</li>
                <li>This project stops following Linear, so it is not read again and nothing comes back.</li>
              </ul>
              {plan.problems.map((problem) => <p key={problem} role="alert" className="text-danger">{problem}</p>)}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={tellLinear} onChange={(event) => setTellLinear(event.target.checked)} />
                <span>Move each Linear issue to a “Moved to pm” state (made in the team if it is missing; that needs a workspace admin). Issues already closed are left as they are.</span></label>
              {tellLinear ? <label className="ml-6 flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={comment} onChange={(event) => setComment(event.target.checked)} /><span>Also leave a one-line comment on each issue.</span></label> : null}
              <label className="flex items-start gap-2"><input type="checkbox" className="mt-1 size-4 accent-primary" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>I have read this.</span></label>
            </div>
          ) : null}
          {busy && progress ? <p role="status" className="text-sm text-muted-foreground">{progress}</p> : null}
          {outcome ? (
            <div className="grid gap-2 text-sm">
              <p>Done. {outcome.content.length || outcome.linear.length ? 'Some things did not come over:' : 'Everything came over.'}</p>
              {outcome.content.map((item) => <p key={`c${item.id}`} className="text-muted-foreground">{item.external_id}: {item.problems.join('; ')}</p>)}
              {outcome.linear.map((item) => <p key={`l${item.id}`} className="text-muted-foreground">{item.external_id} in Linear: {item.error}</p>)}
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{outcome ? 'Close' : 'Cancel'}</Button>
            {outcome?.content.length || outcome?.linear.length ? <Button type="button" variant="outline" disabled={busy} onClick={again}>Try again</Button> : null}
            {plan && !converted ? <Button type="button" disabled={!confirmed || !plan.ready || busy} onClick={run}><ArrowRightLeft aria-hidden="true" /> {busy ? 'Moving…' : `Move ${plural(plan.tasks.total, 'task')} to pm`}</Button> : null}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
