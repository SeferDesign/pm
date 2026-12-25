'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CircleAlert, CircleCheck, ExternalLink, GitMerge, Mail, PackageCheck, PenLine } from 'lucide-react';
import { apiFetch } from '../lib/client-api.js';
import { linkTarget, mayHaveArtifacts, plural, pullRequestLabel, sourceLabels, timeAgo, today } from '../lib/format.js';
import { ColorDot, Button, Input, Spinner } from '@seferdesign/ui';
import CopyButton from './CopyButton.js';
import { undoWrapUp } from '../lib/undo-wrap-up.js';
import LazyMarkdown from './LazyMarkdown.js';
import MarkdownField from './MarkdownField.js';
import { PictureStrip, TaskArtifactsProvider } from './TaskArtifacts.js';

const pollEvery = 2000;
const giveUpAfter = 4 * 60 * 1000;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** What each step said, in words, once the form was sent. */
function Result({ task, result, onContinue }) {
  const { steps, wrap_up: record, unblocked, still_blocked: stillBlocked } = result;
  const rows = [
    steps.done ? { ok: steps.done.ok, text: steps.done.ok ? 'Marked the task done' : `Could not mark the task done: ${steps.done.error}` } : null,
    { ok: true, text: record.outcome_note ? 'Saved what shipped' : 'Saved the wrap-up (no note)' },
    steps.client_note ? { ok: steps.client_note.ok, text: steps.client_note.ok ? 'Added the update to the client\'s notes' : `Could not add the update to the client's notes: ${steps.client_note.error}`, href: steps.client_note.ok ? `/notes/${steps.client_note.note_id}` : null } : null
  ].filter(Boolean);
  return (
    <div className="grid max-w-3xl gap-4" role="status" data-testid="wrap-up-result">
      <ul className="grid gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm">
        {rows.map((row) => (
          <li key={row.text} className="flex items-start gap-2">
            {row.ok ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />}
            <span className={row.ok ? undefined : 'text-danger'}>{row.text}{row.href ? <Link href={row.href} className="ml-2 underline underline-offset-4">Open the note</Link> : null}</span>
          </li>
        ))}
      </ul>
      {unblocked.length ? (
        <section className="grid gap-2">
          <div className="section-heading"><h2>Now unblocked</h2></div>
          <ul className="task-list">{unblocked.map((item) => <li key={item.id} className="task-row"><Link href={`/tasks/${item.id}`} className="task-title hover:underline">{item.title}</Link></li>)}</ul>
        </section>
      ) : null}
      {stillBlocked.length ? <p className="text-sm text-muted-foreground">{plural(stillBlocked.length, 'task')} still {stillBlocked.length === 1 ? 'waits' : 'wait'} on something else: {stillBlocked.map((item) => item.title).join(', ')}.</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm"><Link href={`/tasks/${task.id}`}>Open the task</Link></Button>
        <Button asChild variant="outline" size="sm"><Link href="/workflows/wrap-up">Wrap up another</Link></Button>
        <Button size="sm" onClick={onContinue}>Continue</Button>
      </div>
    </div>
  );
}

function Pull({ pull }) {
  const details = pull.details;
  return (
    <li className="grid gap-2 rounded-lg border border-border bg-card px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <GitMerge className="size-4 shrink-0 text-info" aria-hidden="true" />
        <a href={pull.url} {...linkTarget(pull.url)} className="task-title hover:underline">{details?.title || pullRequestLabel(pull.url)}</a>
        <span className="text-muted-foreground">{details ? `${details.repo}#${details.number}` : pullRequestLabel(pull.url)}</span>
        {pull.merged_at ? <span className="text-muted-foreground">merged {timeAgo(pull.merged_at)}</span> : null}
        <a href={pull.url} {...linkTarget(pull.url)} className="ml-auto text-muted-foreground hover:text-foreground" aria-label={`Open ${pullRequestLabel(pull.url)} where it lives`}><ExternalLink className="size-4" aria-hidden="true" /></a>
      </div>
      {details ? (
        <p className="text-xs text-muted-foreground">
          {plural(details.changed_files, 'file')} changed, <span className="text-success">+{details.additions}</span> <span className="text-danger">−{details.deletions}</span>{details.author ? ` by ${details.author}` : ''}
          {(details.labels || []).length ? <span className="ml-2">{details.labels.join(', ')}</span> : null}
        </p>
      ) : <p className="text-xs text-muted-foreground">{pull.problem ? `pm could not read it from GitHub: ${pull.problem}` : 'pm reads the details of GitHub pull requests only.'}</p>}
      {details?.body?.trim() ? (
        <details className="group">
          <summary className="w-fit cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">Description</summary>
          <div className="mt-2"><LazyMarkdown>{details.body}</LazyMarkdown></div>
        </details>
      ) : null}
      <PictureStrip from="pull_request" link={pull.url} />
    </li>
  );
}

/**
 * The Wrap up workflow for one task: what merged, then (each optional) mark the task done, say what shipped (the AI drafts it, you edit),
 * write a line for the client and add it to the client's notes, and see what finishing it frees. `data` is GET /tasks/:id/wrap-up.
 */
export default function WrapUpForm({ data }) {
  const router = useRouter();
  const { task, pulls, client } = data;
  const saved = data.wrap_up?.status === 'done' ? data.wrap_up : null;
  const canFinish = data.can_finish && task.state !== 'done';
  const [outcome, setOutcome] = useState(saved?.outcome_note || '');
  const [editorKey, setEditorKey] = useState(0);
  const [update, setUpdate] = useState(saved?.client_update || '');
  const [markDone, setMarkDone] = useState(canFinish);
  const [addNote, setAddNote] = useState(Boolean(client) && !saved?.client_note_id);
  const [draft, setDraft] = useState({ phase: 'idle', problem: null });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [result, setResult] = useState(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  async function askAi() {
    setDraft({ phase: 'asking', problem: null });
    try {
      const asked = await apiFetch(`/tasks/${task.id}/wrap-up/draft`, { method: 'POST', body: {} });
      const started = Date.now();
      for (;;) {
        await sleep(pollEvery);
        if (!alive.current) return;
        const answer = await apiFetch(`/tasks/${task.id}/wrap-up/draft/${asked.id}`);
        if (answer.status === 'done') {
          if (answer.outcome) { setOutcome(answer.outcome); setEditorKey((key) => key + 1); }
          if (answer.client_update) setUpdate(answer.client_update);
          setDraft({ phase: 'idle', problem: answer.outcome || answer.client_update ? null : 'AI had nothing to say about it. Write it by hand.' });
          return;
        }
        if (answer.status === 'failed' || answer.status === 'expired') throw new Error(answer.message || 'AI could not answer');
        if (Date.now() - started > giveUpAfter) throw new Error('No answer from AI yet. Is the Mac helper running?');
      }
    } catch (failure) {
      if (alive.current) setDraft({ phase: 'idle', problem: failure.message });
    }
  }

  /** The next merged task to wrap up; with none, back to Needs Me while anything is waiting there, otherwise to Today. */
  async function leave() {
    let target = '/';
    try {
      const queue = await apiFetch('/wrap-ups');
      const next = queue.items.find((item) => item.task.id !== task.id);
      if (next) target = `/workflows/wrap-up?task=${next.task.id}`;
      else if ((await apiFetch(`/attention?today=${today()}`)).count > 0) target = '/attention';
    } catch {
      // Today is a fine place to land.
    }
    router.push(target);
    router.refresh();
  }

  async function send(body) {
    setBusy(true);
    setProblem(null);
    try {
      const answer = await apiFetch(`/tasks/${task.id}/wrap-up`, { method: 'POST', body: { ...body, today: today() } });
      const failed = [answer.steps?.done, answer.steps?.client_note].some((step) => step && !step.ok);
      // Wrapped up (or skipped) cleanly: back to where the work is. A step that failed, or a wrap-up being edited, stays to say so.
      if (!saved && !failed) {
        const action = { label: 'Undo', onClick: () => undoWrapUp(task, answer, () => { router.push(`/workflows/wrap-up?task=${task.id}`); router.refresh(); }) };
        if (body.skip) toast(`Skipped “${task.title}”`, { action });
        else toast.success(`Wrapped up “${task.title}”`, { action, description: answer.unblocked?.length ? `Now unblocked: ${answer.unblocked.map((item) => item.title).join(', ')}` : undefined });
        await leave();
        return;
      }
      setResult(answer);
      router.refresh();
    } catch (failure) {
      setProblem(failure.message);
    } finally {
      setBusy(false);
    }
  }

  if (result) return <Result task={task} result={result} onContinue={leave} />;
  const hasUpdate = Boolean(update.trim());
  const aiTitle = data.agent_online ? 'AI drafts it from the task and its pull requests, through the Mac helper' : 'Mac helper offline';

  return (
    <form className="grid max-w-3xl gap-6" onKeyDownCapture={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); event.stopPropagation(); if (!busy) event.currentTarget.requestSubmit(); } }} onSubmit={(event) => { event.preventDefault(); send({ mark_done: markDone && canFinish, outcome_note: outcome, client_update: update, add_to_client_notes: addNote && hasUpdate }); }}>
      <section className="grid gap-2">
        <div className="section-heading">
          <h2 className="flex min-w-0 items-center gap-2"><ColorDot color={task.client_color} /><Link href={`/tasks/${task.id}`} className="truncate hover:underline">{task.title}</Link></h2>
        </div>
        <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground">{[task.client_name, task.project_name, task.state === 'done' ? 'Done' : null].filter(Boolean).map((text) => <span key={text}>{text}</span>)}</p>
        <TaskArtifactsProvider task={task} enabled={mayHaveArtifacts(task)}>
          {pulls.length ? <ul className="grid gap-2">{pulls.map((pull) => <Pull key={pull.url} pull={pull} />)}</ul> : (
            <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">No merged pull request.</p>
          )}
        </TaskArtifactsProvider>
      </section>

      <section className="grid gap-2">
        <div className="section-heading"><h2>Finish the task</h2></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={markDone && canFinish} disabled={!canFinish} onChange={(event) => setMarkDone(event.target.checked)} />
          Mark the task done{sourceLabels[task.source] ? ` at ${sourceLabels[task.source]}` : ''}
        </label>
        {!data.can_finish && task.state !== 'done' ? <p className="form-help">pm can’t finish this kind of task at its source.</p> : null}
      </section>

      <section className="grid gap-2">
        <div className="section-heading">
          <h2>What shipped</h2>
          <Button type="button" variant="outline" size="sm" disabled={!data.agent_online || draft.phase === 'asking'} title={aiTitle} onClick={askAi}>
            {draft.phase === 'asking' ? <Spinner /> : <PenLine aria-hidden="true" />}{draft.phase === 'asking' ? 'Drafting…' : 'Draft with AI'}
          </Button>
        </div>
        <MarkdownField key={editorKey} value={outcome} onChange={setOutcome} ariaLabel="What shipped" minHeight="8rem" />
        {draft.problem ? <p className="text-sm text-danger" role="alert">{draft.problem}</p> : null}
      </section>

      <section className="grid gap-2">
        <div className="section-heading"><h2>Tell the client</h2></div>
        <label className="grid gap-1 text-sm">
          <span className="form-label">One line for {client?.name || 'the client'}</span>
          <Input value={update} onChange={(event) => setUpdate(event.target.value)} maxLength={500} />
        </label>
        {hasUpdate ? (
          <div className="flex flex-wrap gap-2">
            <CopyButton text={update} label="Copy" />
            <Button asChild variant="outline" size="sm"><a href={`mailto:?subject=${encodeURIComponent(task.title)}&body=${encodeURIComponent(update)}`}><Mail aria-hidden="true" /> Open in Mail</a></Button>
          </div>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={addNote && hasUpdate && Boolean(client)} disabled={!hasUpdate || !client} onChange={(event) => setAddNote(event.target.checked)} />
          Add it to {client ? `${client.name}'s notes` : 'the client\'s notes'}
        </label>
      </section>

      <section className="grid gap-2">
        <div className="section-heading"><h2>{task.state === 'done' ? 'Unblocked' : 'Unblocked once it is done'}</h2></div>
        {data.unblocked.length ? (
          <ul className="task-list">{data.unblocked.map((item) => <li key={item.id} className="task-row"><Link href={`/tasks/${item.id}`} className="task-title hover:underline">{item.title}</Link><span className="task-meta">{item.external_id}</span></li>)}</ul>
        ) : <p className="text-sm text-muted-foreground">Nothing was waiting on this task.</p>}
        {data.still_blocked.length ? <p className="text-sm text-muted-foreground">{plural(data.still_blocked.length, 'more task')} also {data.still_blocked.length === 1 ? 'waits' : 'wait'} on something else: {data.still_blocked.map((item) => item.title).join(', ')}.</p> : null}
      </section>

      {problem ? <p className="text-sm text-danger" role="alert">{problem}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}><PackageCheck aria-hidden="true" />{busy ? 'Saving…' : saved ? 'Save the wrap-up' : 'Wrap up'}</Button>
        {saved ? null : <Button type="button" variant="ghost" disabled={busy} onClick={() => send({ skip: true })}>Skip it</Button>}
        <Button asChild variant="ghost"><Link href="/workflows/wrap-up">Back to the list</Link></Button>
      </div>
    </form>
  );
}
