'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, LoaderCircle, CalendarPlus, CalendarX, Plus, Sparkles, Trash2, Undo2, X, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { applyEdits, clock12, dayLabel, dayOfLocal, duration } from '../lib/plan.js';
import DayTimeline from './DayTimeline.js';
import BrandIcon from './BrandIcon.js';
import RichSelect, { ColorDot } from './RichSelect.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Input } from './ui/input.js';

const statusText = { drafting: 'AI is working on it', proposed: 'Proposed', locked: 'Booked on your calendar', discarded: 'Discarded' };

/**
 * One plan: the proposed blocks beside the calendar, editable until it is booked. Edits are kept here (start time and
 * length by block) and saved when you book, or with "Save changes".
 */
export default function PlanView({ initial }) {
  const router = useRouter();
  const [plan, setPlan] = useState(initial);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(null);
  const [instruction, setInstruction] = useState('');
  const [addId, setAddId] = useState('');
  const locked = plan.status === 'locked';
  const drafting = plan.status === 'drafting';
  const dirty = Object.keys(edits).length > 0;
  const blocks = useMemo(() => applyEdits(plan.blocks, edits), [plan.blocks, edits]);

  // While the AI works, look every few seconds. The API settles a plan that waits too long on its own.
  useEffect(() => {
    if (!drafting) return undefined;
    const timer = setInterval(async () => {
      try {
        const next = await apiFetch(`/plans/${plan.id}`);
        if (next.status !== 'drafting') { setPlan(next); toast.success('AI proposed a plan'); }
      } catch { /* try again on the next tick */ }
    }, 3000);
    return () => clearInterval(timer);
  }, [drafting, plan.id]);

  const edit = (id, change) => setEdits((previous) => ({ ...previous, [id]: { ...previous[id], ...change } }));

  async function run(name, action, done, { keepEdits = false } = {}) {
    setBusy(name);
    try {
      const next = await action();
      if (next) { setPlan(next); if (!keepEdits) setEdits({}); }
      if (done) toast.success(done);
      router.refresh();
    } catch (error) {
      toast.error('Could not do that', { description: error.message });
    } finally {
      setBusy(null);
    }
  }

  // Clicking a calendar event ignores it (or counts it again). Its time is freed in this plan; Re-run plans again with it.
  const toggleEvent = (event) => {
    if (locked || drafting || busy) return;
    const keys = new Set(plan.days.flatMap((day) => day.events.filter((item) => item.ignored).map((item) => item.key)));
    if (keys.has(event.key)) keys.delete(event.key); else keys.add(event.key);
    run('ignore', () => apiFetch(`/plans/${plan.id}/ignored`, { method: 'PUT', body: { ignored: [...keys] } }), keys.has(event.key) ? `Ignoring ${event.title}` : `Counting ${event.title} again`, { keepEdits: true });
  };
  const ignoredCount = plan.days.reduce((sum, day) => sum + day.events.filter((item) => item.ignored).length, 0);

  const payload = () => blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.start_local, end_local: block.end_local, reason: block.reason }));
  const save = () => apiFetch(`/plans/${plan.id}`, { method: 'PATCH', body: { blocks: payload() } });
  const lock = async () => {
    const saved = dirty ? await save() : plan;
    return apiFetch(`/plans/${saved.id}/lock`, { method: 'POST' });
  };

  const planDays = plan.days.length ? plan.days : [];
  const byDay = (list, day) => list.filter((item) => dayOfLocal(item.start_local) === day);
  const emptyPlan = !blocks.length && !drafting;

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={locked ? 'default' : 'outline'}>{drafting ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}{statusText[plan.status]}</Badge>
        {plan.source === 'claude' ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Sparkles className="size-3.5" aria-hidden="true" /> Planned by AI</span> : plan.source === 'rules' ? <span className="text-xs text-muted-foreground">Planned by pm&apos;s rules</span> : null}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {locked ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run('unlock', () => apiFetch(`/plans/${plan.id}/unlock`, { method: 'POST' }), 'Removed from your calendar')}><CalendarX aria-hidden="true" /> Unbook</Button>
          ) : (
            <>
              {dirty ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEdits({})}><Undo2 aria-hidden="true" /> Undo edits</Button> : null}
              {dirty ? <Button variant="outline" size="sm" disabled={busy || drafting} onClick={() => run('save', save, 'Saved')}>Save changes</Button> : null}
              <Button variant="outline" size="sm" disabled={busy || drafting}
                title="Plan again from scratch with the same request and settings, counting the events you ignored as free. Replaces any edits you have made here."
                onClick={() => { if (dirty && !window.confirm('Re-running replaces the changes you have made here. Continue?')) return; run('rerun', () => apiFetch(`/plans/${plan.id}/rerun`, { method: 'POST', body: {} }), 'Planning again'); }}>
                <RotateCw aria-hidden="true" /> {busy === 'rerun' ? 'Planning…' : 'Re-run'}
              </Button>
              <Button size="sm" disabled={busy || drafting || emptyPlan} onClick={() => run('lock', lock, `Added ${blocks.length} ${blocks.length === 1 ? 'event' : 'events'} to your calendar`)}>
                <CalendarPlus aria-hidden="true" /> {busy === 'lock' ? 'Booking…' : dirty ? 'Save & book' : 'Approve & book'}
              </Button>
            </>
          )}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => {
            if (!window.confirm(locked ? 'Discard this plan and remove its events from your calendar?' : 'Discard this plan?')) return;
            run('discard', async () => { await apiFetch(`/plans/${plan.id}`, { method: 'DELETE' }); window.location.reload(); return null; });
          }}><Trash2 aria-hidden="true" /> Discard</Button>
        </div>
      </div>

      {plan.note ? <p className="text-sm text-muted-foreground">{plan.note}</p> : null}
      {plan.summary ? <p className="text-sm">{plan.summary}</p> : null}
      {plan.problems?.length ? (
        <ul className="grid gap-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {plan.problems.map((problem) => <li key={problem}>{problem}</li>)}
        </ul>
      ) : null}

      {drafting ? <p className="text-sm text-muted-foreground">The rule-based plan is below while the AI thinks. It needs <code>pm agent</code> running on your Mac.</p> : null}
      {!locked ? <p className="text-sm text-muted-foreground">{ignoredCount ? `The planner is ignoring ${ignoredCount} calendar ${ignoredCount === 1 ? 'event' : 'events'}, so ${ignoredCount === 1 ? 'its time counts' : 'their time counts'} as free. Your calendar is unchanged. Click Re-run to plan again with that, or click an ignored event above the day to count it again.` : 'Click a calendar event to have the planner ignore it. Your calendar is never changed; Re-run then plans again with that time free.'}</p> : null}
      {emptyPlan ? <p className="text-sm text-muted-foreground">Nothing fits. Add a task below, or free some time on your calendar and plan again.</p> : null}

      <div className={plan.kind === 'week' ? 'grid gap-6' : 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]'}>
        <div className={plan.kind === 'week' ? 'grid gap-3 md:grid-cols-3 xl:grid-cols-5' : 'grid gap-3'}>
        {planDays.map((day) => {
          const dayBlocks = byDay(blocks, day.day);
          return (
            <section key={day.day} className="grid content-start gap-3 rounded-lg border border-border bg-card p-3">
              <div className="section-heading"><h2>{dayLabel(day.day)}</h2><span className="section-note">{duration(dayBlocks.reduce((sum, block) => sum + block.minutes, 0))} planned</span></div>
              {day.events.some((event) => event.ignored) ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span>Ignored:</span>
                  {day.events.filter((event) => event.ignored).map((event) => (
                    <button key={event.id} type="button" disabled={locked || drafting || Boolean(busy)} onClick={() => toggleEvent(event)}
                      className="max-w-full truncate rounded-full border border-dashed border-border px-2 py-0.5 line-through hover:border-foreground/40 hover:text-foreground disabled:opacity-60"
                      title="Ignored by the planner only; your calendar is not changed. Click to count it again">
                      {clock12(event.start_local)} {event.title}
                    </button>
                  ))}
                </div>
              ) : null}
              <DayTimeline events={day.events} blocks={dayBlocks} start={plan.settings.work_start} end={plan.settings.work_end} compact={plan.kind === 'week'} onEvent={locked || drafting ? null : toggleEvent} />
            </section>
          );
        })}
        </div>
        <section className="grid content-start gap-3">
          <div className="section-heading"><h2>Blocks</h2><span className="section-note">{blocks.length}</span></div>
          {blocks.map((block) => (
            <div key={block.id} className="grid gap-2 rounded-md border border-border bg-card p-3 text-sm">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{block.title}</div>
                  {block.reason ? <div className="text-xs text-muted-foreground">{block.reason}</div> : null}
                  {block.tasks?.length ? <div className="mt-1 text-xs text-muted-foreground">{block.tasks.map((task) => task.title).join(' · ')}</div> : null}
                </div>
                {locked ? <Badge variant="outline"><CalendarCheck aria-hidden="true" /> On calendar</Badge> : (
                  <Button variant="ghost" size="icon" className="size-7" aria-label={`Remove ${block.title}`} onClick={() => edit(block.id, { removed: true })}><X aria-hidden="true" /></Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {plan.kind === 'week' ? <span className="text-xs text-muted-foreground">{dayLabel(dayOfLocal(block.start_local))}</span> : null}
                {locked ? <span className="text-muted-foreground">{clock12(block.start_local)}–{clock12(block.end_local)} · {duration(block.minutes)}</span> : (
                  <>
                    <Input type="time" step={300} className="h-8 w-28 text-xs" aria-label={`Start of ${block.title}`} value={block.start_local.slice(11, 16)} onChange={(event) => event.target.value && edit(block.id, { start: event.target.value })} />
                    <Input type="number" min={5} max={480} step={5} className="h-8 w-20 text-xs" aria-label={`Minutes for ${block.title}`} value={block.minutes} onChange={(event) => Number(event.target.value) > 0 && edit(block.id, { minutes: Number(event.target.value) })} />
                    <span className="text-xs text-muted-foreground">min</span>
                  </>
                )}
              </div>
            </div>
          ))}

          {!locked && plan.candidates.length ? (
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (addId) run('add', () => apiFetch(`/plans/${plan.id}/tasks`, { method: 'POST', body: { task_id: Number(addId) } }), 'Added'); setAddId(''); }}>
              <RichSelect className="min-w-0 flex-1" aria-label={plan.by === 'project' ? 'Add a project' : 'Add a task'} value={addId} onValueChange={setAddId}
                placeholder={plan.by === 'project' ? 'Add a project…' : 'Add a task…'}
                options={plan.candidates.filter((task) => !blocks.some((block) => block.task_id === task.id)).map((task) => ({
                  value: String(task.id), label: task.title, description: task.client_name || undefined,
                  icon: plan.by === 'project' || !task.source ? <ColorDot color={task.client_color} /> : <BrandIcon source={task.source} />
                }))} />
              <Button type="submit" variant="outline" size="sm" disabled={!addId || busy}><Plus aria-hidden="true" /> Add</Button>
            </form>
          ) : null}

          {plan.deferred.length ? (
            <div className="grid gap-1 text-sm">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Did not fit</div>
              {plan.deferred.map((item) => <div key={item.task_id} className="text-muted-foreground">{item.title || `Task ${item.task_id}`}: {item.reason}</div>)}
            </div>
          ) : null}

          {!locked ? (
            <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (instruction.trim()) run('revise', () => apiFetch(`/plans/${plan.id}/revise`, { method: 'POST', body: { instruction } }), 'Asked the AI to revise it').then(() => setInstruction('')); }}>
              <label className="text-xs font-medium uppercase tracking-wide text-muted-foreground" htmlFor="plan-instruction">Ask AI to change it</label>
              <Input id="plan-instruction" value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Keep the afternoon clear, and put the Acme work first" />
              <Button type="submit" variant="outline" size="sm" disabled={!instruction.trim() || busy || drafting}><Sparkles aria-hidden="true" /> {busy === 'revise' ? 'Asking…' : 'Revise with AI'}</Button>
            </form>
          ) : null}
        </section>
      </div>
    </div>
  );
}
