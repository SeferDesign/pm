'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowUp, LoaderCircle, CalendarClock, CalendarPlus, CalendarX, Lock, LockOpen, Plus, Save, Trash2, Undo2, X, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { useClock, useLocalized } from './LocaleProvider.js';
import { durationText, today } from '../lib/format.js';
import { applyEdits, placement, dayCapacity, dayLabel, dayOfLocal, minutesOfLocal, unplanned } from '../lib/plan.js';
import DayTimeline from './DayTimeline.js';
import PlanRules from './PlanRules.js';
import BrandIcon from './BrandIcon.js';
import { progressToast } from '../lib/progress.js';
import { ColorDot, RichSelect, Button, Input, ProgressBar } from '@seferdesign/ui';
import { useShowMore } from './ShowMore.js';
import PlanningOverlay from './PlanningOverlay.js';

const statusText = { drafting: 'AI is planning', proposed: 'Proposed', locked: 'Booked', discarded: 'Discarded' };

/**
 * One plan: the proposed blocks beside the calendar, editable until it is booked. Edits are kept here (start time, length and
 * lock by block) and saved when you book, or with "Save changes". A block can be dragged on the calendar to move it, and locked
 * so a re-run plans around it instead of replacing it.
 */
export default function PlanView({ initial, past = false }) {
  const clock12 = useClock();
  const said = useLocalized();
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
  // The quick plan that stands in while AI works is not shown: its blocks and what did not fit appear once the plan is made.
  // Locked blocks are not part of it: they stay where they are, so they stay on screen.
  const shown = drafting && !plan.revising ? blocks.filter((block) => block.pinned) : blocks;

  // While the AI works, look every few seconds. The API settles a plan that waits too long on its own.
  useEffect(() => {
    if (!drafting) return undefined;
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await apiFetch(`/plans/${plan.id}`);
        if (next.status !== 'drafting') { setPlan(next); toast.success(plan.revising ? 'AI is done' : 'AI proposed a plan'); }
      } catch { /* try again on the next tick */ }
    }, 3000);
    return () => clearInterval(timer);
  }, [drafting, plan.id, plan.revising]);

  const edit = (id, change) => setEdits((previous) => ({ ...previous, [id]: { ...previous[id], ...change } }));

  async function run(name, action, done, { keepEdits = false, inProgress = false } = {}) {
    setBusy(name);
    try {
      const next = await action();
      if (next) { setPlan(next); if (!keepEdits) setEdits({}); }
      if (done) (inProgress ? progressToast : toast.success)(done);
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

  const payload = () => blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.start_local, end_local: block.end_local, reason: block.reason, pinned: Boolean(block.pinned) }));
  const save = () => apiFetch(`/plans/${plan.id}`, { method: 'PATCH', body: { blocks: payload() } });
  const lock = async () => {
    const saved = dirty ? await save() : plan;
    return apiFetch(`/plans/${saved.id}/lock`, { method: 'POST' });
  };

  // Anything that asks the server to change the plan (re-run, revise, add a task) works from what is saved, so what you changed so far is saved first.
  // Re-running replaces every block that is not locked; locked ones stay as you left them.
  const afterSaving = (action) => async () => {
    if (dirty) await save();
    return action();
  };
  const rerun = afterSaving(() => apiFetch(`/plans/${plan.id}/rerun`, { method: 'POST', body: {} }));
  // A lock is saved the moment you set it (with what you changed so far), so it is never lost to a re-run, a revision or leaving the page.
  const setLock = (block, pinned) => run('lock-block', () => apiFetch(`/plans/${plan.id}`, { method: 'PATCH', body: { blocks: payload().map((item) => (item.id === block.id ? { ...item, pinned } : item)) } }), pinned ? `Locked ${block.title}: a re-run keeps it here` : `Unlocked ${block.title}`);
  // A block can go anywhere, even over a meeting or another block (a note on its row says so), except past midnight.
  const placed = (block) => { const day = plan.days.find((item) => item.day === dayOfLocal(block.start_local)); return day ? placement(block, minutesOfLocal(block.start_local), { blocks: byDay(blocks, day.day), free: day.free }) : 'ok'; };
  const placeable = (day) => (block, start) => placement(block, start, { blocks: byDay(blocks, day.day), free: day.free });
  const resizeBlock = (day) => (block, { start, minutes }) => {
    if (placeable(day)({ ...block, minutes }, minutesOfLocal(`${block.start_local.slice(0, 11)}${start}`)) === 'blocked') { toast.error('That would run past midnight'); return; }
    edit(block.id, { start, minutes });
  };
  const moveBlock = (day) => (block, start) => {
    if (placeable(day)(block, minutesOfLocal(`${block.start_local.slice(0, 11)}${start}`)) === 'blocked') { toast.error('That would run past midnight'); return; }
    edit(block.id, { start });
  };

  const planDays = plan.days.length ? plan.days : [];
  const byDay = (list, day) => list.filter((item) => dayOfLocal(item.start_local) === day);
  const emptyPlan = !blocks.length && !drafting;

  // What can be added: any active client or project with no block yet, and in a plan by task the tasks worth planning too.
  const byProject = plan.by === 'project';
  const addable = [
    ...(byProject ? [] : plan.candidates.filter((task) => !blocks.some((block) => block.task_id === task.id)).map((task) => ({
      value: String(task.id), label: task.title, description: task.client || undefined,
      icon: task.source ? <BrandIcon source={task.source} /> : <ColorDot color={task.client_color} />
    }))),
    ...(plan.projects || []).map((project) => ({
      value: project.key, label: project.title, description: project.open === 1 ? '1 open task' : project.open ? `${project.open} open tasks` : undefined, icon: <ColorDot color={project.client_color} />
    }))
  ];
  const addBody = (value) => (value.startsWith('p') ? { project_id: Number(value.slice(1)) } : value.startsWith('c') ? { client_id: Number(value.slice(1)) } : { task_id: Number(value) });
  const addLabel = byProject ? 'Add a project' : 'Add a task or project';

  const week = plan.kind === 'week';
  const add = (body) => run('add', afterSaving(() => apiFetch(`/plans/${plan.id}/tasks`, { method: 'POST', body })), 'Added');
  const [tray, moreTray] = useShowMore(week && !locked && !drafting ? unplanned(plan, blocks) : [], 12);

  // What a day of the plan draws: its ignored events (to count again) and its hours.
  const ignoredOf = (day) => (day.events.some((event) => event.ignored) ? (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span>Ignored</span>
      {day.events.filter((event) => event.ignored).map((event) => (
        <button key={event.id} type="button" disabled={locked || drafting || Boolean(busy)} onClick={() => toggleEvent(event)}
          className="max-w-full truncate rounded-full border border-dashed border-border px-2.5 py-1 hover:border-foreground/40 hover:text-foreground disabled:opacity-60"
          title="Ignored by the planner only. Click to count it again">
          {clock12(event.start_local)} {event.title}
        </button>
      ))}
    </div>
  ) : null);
  const timelineOf = (day, dayBlocks) => (
    <div className="relative">
      <div className={drafting ? 'pointer-events-none opacity-45' : undefined} aria-busy={drafting}>
        <DayTimeline events={day.events} blocks={dayBlocks} lunch={day.lunch} start={plan.settings.work_start} end={plan.settings.work_end} compact={week} tinted={week} onEvent={locked || drafting ? null : toggleEvent}
          onMoveBlock={locked || drafting || busy ? null : moveBlock(day)} onResizeBlock={locked || drafting || busy ? null : resizeBlock(day)} placement={placeable(day)} />
      </div>
      {drafting ? <PlanningOverlay engine={plan.device_request ? 'Apple FM, on a device' : 'Claude, through the Mac helper'} compact={week} /> : null}
    </div>
  );

  // A week's day: its name and date, how full it is, and its hours, with no box around it.
  const weekColumn = (day) => {
    const dayBlocks = byDay(shown, day.day);
    const { planned, capacity, free } = dayCapacity(day, dayBlocks, plan.settings);
    const [weekday] = dayLabel(day.day).split(',');
    const isToday = day.day === today();
    const room = free < 0 ? `${durationText(-free)} over` : `${durationText(free)} free`;
    return (
      <section key={day.day} aria-label={dayLabel(day.day)} className="row-span-3 grid min-w-0 grid-rows-subgrid content-start gap-y-2">
        <div className="grid content-start gap-2">
          <h2 className="flex h-8 items-center gap-1.5 text-sm">
            <span className="text-muted-foreground">{weekday}</span>
            <span aria-current={isToday ? 'date' : undefined} className={`text-base font-semibold tabular-nums ${isToday ? 'flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground' : ''}`}>{Number(day.day.slice(8))}</span>
          </h2>
          {drafting ? null : (
            <div className="grid gap-1" title={`${durationText(planned)} planned of ${durationText(capacity)}`}>
              <ProgressBar size="sm" tone={free < 0 ? 'danger' : 'primary'} value={capacity ? planned / capacity : planned ? 1 : 0} label={`Planned, ${dayLabel(day.day)}`} valueText={room} />
              <span className={`text-xs ${free < 0 ? 'text-danger' : 'text-muted-foreground'}`}>{room}</span>
            </div>
          )}
        </div>
        <div>{ignoredOf(day)}</div>
        {timelineOf(day, dayBlocks)}
      </section>
    );
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium">{drafting ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}{statusText[plan.status]}</span>
        {plan.source === 'claude' || plan.source === 'device' ? <span className="text-xs text-muted-foreground" title={plan.source === 'device' ? 'Apple FM' : 'Claude'}>By AI</span> : plan.source === 'rules' ? <span className="text-xs text-muted-foreground">By rules</span> : null}
        {plan.origin === 'auto' ? <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><CalendarClock className="size-3.5" aria-hidden="true" /> Planned automatically</span> : null}
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">
          {locked ? (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => run('unlock', () => apiFetch(`/plans/${plan.id}/unlock`, { method: 'POST' }), 'Removed from your calendar')}><CalendarX aria-hidden="true" /> Unbook</Button>
          ) : (
            <>
              <Button size="sm" className="max-sm:order-first max-sm:w-full" disabled={busy || drafting || emptyPlan} onClick={() => run('lock', lock, `Added ${blocks.length} ${blocks.length === 1 ? 'event' : 'events'} to your calendar`)}>
                <CalendarPlus aria-hidden="true" /> {busy === 'lock' ? 'Booking…' : dirty ? 'Save & book' : 'Approve & book'}
              </Button>
              {dirty ? <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEdits({})}><Undo2 aria-hidden="true" /> Undo</Button> : null}
              {dirty ? <Button variant="outline" size="sm" disabled={busy || drafting} onClick={() => run('save', save, 'Saved')}><Save aria-hidden="true" /> Save</Button> : null}
              <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={busy || drafting || past}
                title={past ? 'This plan is for days before today' : 'Re-plan with ignored events free. Replaces unlocked blocks.'}
                onClick={() => { if (dirty && !window.confirm('Re-run? Unlocked blocks, including moved ones, are replaced.')) return; run('rerun', rerun, 'Planning again', { inProgress: true }); }}>
                <RotateCw aria-hidden="true" /> {busy === 'rerun' ? 'Planning…' : 'Re-run'}
              </Button>
            </>
          )}
          <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label="Discard plan" title="Discard plan" disabled={busy} onClick={() => {
            if (!window.confirm(locked ? 'Discard this plan and remove its events from your calendar?' : 'Discard this plan?')) return;
            run('discard', async () => { await apiFetch(`/plans/${plan.id}`, { method: 'DELETE' }); window.location.reload(); return null; });
          }}><Trash2 aria-hidden="true" /></Button>
        </div>
      </div>

      {plan.summary && !drafting ? <p className="text-sm">{said(plan.summary)}</p> : null}
      {plan.problems?.length ? (
        <ul className="grid gap-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          {plan.problems.map((problem) => <li key={problem}>{said(problem)}</li>)}
        </ul>
      ) : null}

      {drafting ? <p className="text-sm text-muted-foreground">{plan.revising ? 'AI is changing the plan.' : <>AI is planning: {shown.length ? 'the other blocks' : 'the blocks'} appear when it is done.</>}{plan.device_request ? '' : <> It needs the Mac helper running.</>}</p> : null}
      {!locked && ignoredCount ? <p className="text-sm text-muted-foreground">Ignoring {ignoredCount} {ignoredCount === 1 ? 'event' : 'events'}. Re-run to use the free time.</p> : null}
      {plan.note && !drafting ? <p className="text-sm text-muted-foreground">{said(plan.note)}</p> : null}
      {emptyPlan ? <p className="text-sm text-muted-foreground">Nothing fits. Add a task, or free up time and re-run.</p> : null}

      <PlanRules rules={plan.rules} />

      <div className={week ? 'grid grid-cols-[minmax(0,1fr)] gap-6' : 'grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]'}>
        {week ? (
          <div className="grid min-w-0 gap-4">
            <div className="grid auto-cols-[minmax(9rem,1fr)] grid-flow-col grid-rows-[auto_auto_auto] gap-x-3 overflow-x-auto pb-1">{planDays.map(weekColumn)}</div>
            {tray.length ? (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Unplanned">
                <span className="mr-1 text-sm text-muted-foreground" aria-hidden="true">Unplanned</span>
                {tray.map((item) => {
                  const body = (
                    <>
                      <ColorDot color={item.color} />
                      <span className="max-w-60 truncate">{item.title}</span>
                      {item.minutes ? <span className="text-muted-foreground">{durationText(item.minutes)}</span> : null}
                      {item.reason ? <span className="sr-only">Did not fit: {said(item.reason)}</span> : null}
                    </>
                  );
                  const look = `rounded-full font-normal ${item.reason ? 'border-warning/50' : ''}`;
                  const why = item.reason ? `Did not fit: ${said(item.reason)}` : undefined;
                  return item.body
                    ? <Button key={item.key} type="button" variant="outline" size="sm" className={look} title={why || `Add ${item.title}`} disabled={Boolean(busy)} onClick={() => add(item.body)}>{body}</Button>
                    : <span key={item.key} className={`inline-flex h-8 items-center gap-2 border px-3 text-sm ${look}`} title={why}>{body}</span>;
                })}
                {moreTray}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="grid gap-3">
            {planDays.map((day) => {
              const dayBlocks = byDay(shown, day.day);
              return (
                <section key={day.day} aria-label={dayLabel(day.day)} className="grid content-start gap-3 pt-2">
                  {ignoredOf(day)}
                  {timelineOf(day, dayBlocks)}
                </section>
              );
            })}
          </div>
        )}
        <section aria-label="Blocks" className={week ? 'grid content-start gap-4' : 'grid content-start gap-4 lg:border-l lg:border-border lg:pl-6'}>
          {drafting ? null : <h2 className="border-b border-border pb-2 text-sm font-semibold">{durationText(shown.reduce((sum, block) => sum + block.minutes, 0))} planned</h2>}
          {shown.length ? (
            <div className="grid gap-3">
              {shown.map((block) => (
                <div key={block.id} className="grid gap-1 text-sm">
                  {/* A row is the block and how long it is; opening it has its tasks, times and lock. */}
                  <details className="group/block">
                    <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1 truncate">{block.title}</span>
                      {block.pinned ? <Lock className="size-3 shrink-0 text-muted-foreground" aria-label="Locked" /> : null}
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{plan.kind === 'week' ? `${dayLabel(dayOfLocal(block.start_local)).split(',')[0]}, ` : ''}{durationText(block.minutes)}</span>
                    </summary>
                    <div className="grid gap-2 py-2">
                      {block.reason ? <div className="text-xs text-muted-foreground">{said(block.reason)}</div> : null}
                      {block.tasks?.length ? <div className="text-xs text-muted-foreground">{block.tasks.map((task) => task.title).join(', ')}</div> : null}
                      <div className="flex flex-wrap items-center gap-2">
                        {locked ? <span className="text-xs text-muted-foreground">{clock12(block.start_local)}–{clock12(block.end_local)}</span> : (
                          <>
                            <Input type="time" step={300} className="h-8 w-32 text-sm" aria-label={`Start of ${block.title}`} value={block.start_local.slice(11, 16)} onChange={(event) => event.target.value && edit(block.id, { start: event.target.value })} />
                            <Input type="number" min={5} max={480} step={5} className="h-8 w-20 text-sm" aria-label={`Minutes for ${block.title}`} value={block.minutes} onChange={(event) => Number(event.target.value) > 0 && edit(block.id, { minutes: Number(event.target.value) })} />
                            <span className="text-xs text-muted-foreground">min</span>
                            <span className="ml-auto flex">
                              <Button variant={block.pinned ? 'secondary' : 'ghost'} size="icon" className="size-8" aria-label={`${block.pinned ? 'Unlock' : 'Lock'} ${block.title}`} aria-pressed={Boolean(block.pinned)}
                                disabled={Boolean(busy) || drafting} title={block.pinned ? 'Locked in place. Click to unlock' : 'Lock it so Re-run and Ask AI leave it where it is'} onClick={() => setLock(block, !block.pinned)}>
                                {block.pinned ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
                              </Button>
                              <Button variant="ghost" size="icon" className="size-8" aria-label={`Remove ${block.title}`} onClick={() => edit(block.id, { removed: true })}><X aria-hidden="true" /></Button>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </details>
                  {!locked && placed(block) === 'overlap' ? <p className="text-xs text-warning">It overlaps another block.</p> : null}
                  {!locked && placed(block) === 'busy' ? <p className="text-xs text-warning">Overlaps a meeting or is outside working hours.</p> : null}
                </div>
              ))}
            </div>
          ) : null}

          {/* A week that can still change lists these in the Unplanned tray under its days. */}
          {plan.deferred.length && !drafting && !(week && !locked) ? (
            <div className="grid gap-1 text-sm">
              <h3 className="text-xs font-semibold text-warning">Did not fit</h3>
              <ul className="grid gap-1">
                {plan.deferred.map((item) => <li key={item.task_id} title={said(item.reason)}>{item.title || 'A task'}</li>)}
              </ul>
            </div>
          ) : null}

          {!locked ? (
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (instruction.trim()) run('revise', afterSaving(() => apiFetch(`/plans/${plan.id}/revise`, { method: 'POST', body: { instruction } })), 'Asked AI to revise it', { inProgress: true }).then(() => setInstruction('')); }}>
              <Input className="min-w-0 flex-1 border-0 bg-muted" aria-label="Ask AI to change the plan (locked blocks stay)" value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Ask AI to change the plan" />
              <Button type="submit" variant="ghost" size="icon" aria-label="Revise" title="Revise" disabled={!instruction.trim() || busy || drafting || past}>{busy === 'revise' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}</Button>
            </form>
          ) : null}

          {!locked && !drafting && addable.length ? (
            <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (addId) run('add', afterSaving(() => apiFetch(`/plans/${plan.id}/tasks`, { method: 'POST', body: addBody(addId) })), 'Added'); setAddId(''); }}>
              <RichSelect className="min-w-0 flex-1" aria-label={addLabel} value={addId} onValueChange={setAddId}
                placeholder={`${addLabel}…`} options={addable} />
              <Button type="submit" variant="outline" size="sm" disabled={!addId || busy}><Plus aria-hidden="true" /> Add</Button>
            </form>
          ) : null}

        </section>
      </div>
    </div>
  );
}
