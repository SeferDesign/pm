'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarCheck, CalendarDays, CalendarPlus, Check, FolderInput, Hourglass, Minus, Moon, SignalHigh, Square, SquareCheck, Sunrise, Target, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '../lib/client-api.js';
import { batchSummary, changedIds, eligible, undoBatches } from '../lib/bulk.js';
import { plural, today } from '../lib/format.js';
import { addDays, nextMonday } from '../lib/schedule.js';
import { priorityChoices } from '../lib/task-facts.js';
import { PriorityMark } from './PriorityMenu.js';
import { SnoozeDropdown } from './SnoozeMenu.js';
import MoveDialog from './MoveDialog.js';
import { markActed } from './useLeaving.js';
import WaitingDialog from './WaitingDialog.js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroups, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, Button } from '@seferdesign/ui';

/** A menu of days: a few near ones, a day to pick, and what else the action offers (`extra`, such as clearing the plan). */
function DayMenu({ label, icon: Icon, options, disabled, onPick, min, hint, extra = [] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}><Icon aria-hidden="true" /> {label}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {hint ? <DropdownMenuLabel className="font-normal">{hint}</DropdownMenuLabel> : null}
        <DropdownMenuGroups groups={[
          [
            ...options.map(([name, day, ItemIcon]) => <DropdownMenuItem key={name} onSelect={() => onPick(day)}><ItemIcon /> {name}</DropdownMenuItem>),
            <DropdownMenuItem key="pick" onSelect={(event) => event.preventDefault()} className="p-0">
              <label className="flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-sm">
                <CalendarDays aria-hidden="true" /> Pick a day
                <input type="date" className="ml-auto rounded border border-input bg-transparent px-1 text-xs" min={min} aria-label={`${label}: pick a day`}
                  onChange={(event) => event.target.value && onPick(event.target.value)} />
              </label>
            </DropdownMenuItem>
          ],
          extra
        ]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The priority levels as a menu: what the selected tasks' sources let pm choose (Jira has no "None", so a list of only Jira tasks leaves it out). */
function PriorityPicker({ disabled, onPick, tasks }) {
  const choices = priorityChoices({ source: tasks.length && tasks.every((task) => task.source === 'jira') ? 'jira' : '' });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" disabled={disabled}><SignalHigh aria-hidden="true" /> Priority</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="font-normal">Set at each task's source</DropdownMenuLabel>
        <DropdownMenuGroups groups={[choices.map(([value, label]) => (
          <DropdownMenuItem key={value} onSelect={() => onPick(value, label)}>
            {value === 'none' ? <Minus className="size-3.5" aria-hidden="true" /> : <PriorityMark priority={value} decorative />}
            {label}
          </DropdownMenuItem>
        ))]} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The bar of a task list in select mode: how many are selected and what to do to them all (plan, snooze, focus, mark waiting, move, mark
 * done). One request, `POST /v1/tasks/batch`, changes them each as the task's own menu would; the answer says what became of each, so a task
 * its source refuses is named and stays selected for another try. Done, move and a priority write at the source, so they ask first; the ones that only
 * change pm offer Undo in the toast. `tasks` is the selection, `onFinish(failedIds)` takes what is left to select (nothing: select mode ends).
 */
export default function BulkBar({ tasks, everyone, onToggleAll, onFinish, onCancel }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [moving, setMoving] = useState(false);
  const now = today();
  const count = tasks.length;
  const ready = (action) => eligible(action, tasks);
  const off = (action) => busy || !ready(action).length;
  const focusing = !ready('focus').every((task) => task.focus);

  async function undo(batches) {
    try {
      for (const body of batches) await apiFetch('/tasks/batch', { method: 'POST', body });
      toast.success('Put back');
    } catch (error) {
      toast.error('Could not undo that', { description: error.message });
    }
    router.refresh();
  }

  /** Runs the action on the tasks it applies to and says how it went. Returns whether anything changed. */
  async function run(action, fields = {}, { ask = null } = {}) {
    const targets = ready(action);
    if (!targets.length) {
      toast.info('None of the selected tasks can be changed that way');
      return false;
    }
    const skipped = count - targets.length;
    // Done writes at each task's source, so it asks first (a move asks in its dialog); the rest only change what pm keeps.
    const leftAlone = skipped ? `\n\n${plural(skipped, 'selected task')} cannot be changed that way and will be left alone.` : '';
    if (action === 'done' && !window.confirm(`Mark ${plural(targets.length, 'task')} done? Each one is closed in pm, or at its source (GitHub, ClickUp, Linear or Jira), where others will see it.${leftAlone}`)) return false;
    if (ask && !window.confirm(`${ask(plural(targets.length, 'task'))} It is changed at each task's source, where others will see it.${leftAlone}`)) return false;
    setBusy(true);
    try {
      const answer = await apiFetch('/tasks/batch', { method: 'POST', body: { ids: targets.map((task) => task.id), action, ...fields } });
      const summary = batchSummary(action, answer, targets, { focus: fields.focus, plan: fields.planned_for });
      const changed = new Set(changedIds(answer));
      const back = undoBatches(action, targets.filter((task) => changed.has(task.id)));
      const undoable = changed.size && back?.length ? { action: { label: 'Undo', onClick: () => undo(back) } } : {};
      if (summary.ok) toast.success(summary.text, undoable);
      else toast.warning(summary.text, { description: <span className="whitespace-pre-line">{summary.detail}</span>, ...undoable });
      onFinish(answer.results.filter((result) => !result.ok).map((result) => result.id));
      markActed(changed);
      router.refresh();
      return changed.size > 0;
    } catch (error) {
      toast.error('Could not change the tasks', { description: error.message });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const days = [['Today', now, CalendarCheck], ['Tomorrow', addDays(now, 1), Sunrise], ['Next Monday', nextMonday(now), CalendarDays], ['In a week', addDays(now, 7), CalendarDays]];
  return (
    <div role="region" aria-label="Actions for the selected tasks" className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-popover px-3 py-2 text-popover-foreground shadow-lg">
      <span className="text-sm font-medium" role="status" aria-live="polite">{count ? `${count} selected` : 'Select tasks'}</span>
      <Button type="button" variant="ghost" size="sm" onClick={onToggleAll}>{everyone ? 'Select none' : 'Select all'}</Button>
      <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
        <DayMenu label="Plan" icon={CalendarPlus} options={days} disabled={off('plan')} min={now} onPick={(day) => run('plan', { planned_for: day })}
          extra={[<DropdownMenuItem key="clear" onSelect={() => run('plan', { planned_for: null })}><X /> Clear the plan</DropdownMenuItem>]} />
        <SnoozeDropdown hint="Set aside until… (only in pm)" onSnooze={(day, at) => run('snooze', { snooze: day, ...(at && { snooze_at: at }) })}>
          <Button type="button" variant="outline" size="sm" disabled={off('snooze')}><Moon aria-hidden="true" /> Snooze</Button>
        </SnoozeDropdown>
        <Button type="button" variant="outline" size="sm" disabled={off('focus')} onClick={() => run('focus', { focus: focusing })}>
          <Target aria-hidden="true" /> {focusing ? 'Focus' : 'Remove focus'}
        </Button>
        <PriorityPicker tasks={ready('priority')} disabled={off('priority')}
          onPick={(value, label) => run('priority', { priority: value }, { ask: (tasks) => (value === 'none' ? `Clear the priority of ${tasks}?` : `Set the priority of ${tasks} to ${label}?`) })} />
        <Button type="button" variant="outline" size="sm" disabled={off('waiting')} onClick={() => setWaiting(true)}><Hourglass aria-hidden="true" /> Waiting…</Button>
        <Button type="button" variant="outline" size="sm" disabled={off('move')} onClick={() => setMoving(true)}><FolderInput aria-hidden="true" /> Move…</Button>
        <Button type="button" size="sm" disabled={off('done')} onClick={() => run('done')} className="bg-success text-background hover:bg-success/90"><Check aria-hidden="true" /> Mark done</Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
      {waiting ? <WaitingDialog task={{ hold: null }} count={ready('waiting').length} open={waiting} onOpenChange={setWaiting} onSave={(fields) => run('waiting', fields)} /> : null}
      {moving ? <MoveDialog task={{ project_id: null }} count={ready('move').length} open={moving} onOpenChange={setMoving} onMove={(project) => run('move', { project })} /> : null}
    </div>
  );
}

/**
 * Select mode for a list of `tasks`: `startButton` is the checkbox that turns it on and off (offered when there is more than one
 * task to select), `lead(task)` is the checkbox for a row while it is on, and `bar` the bar under the list. Esc or Cancel ends it, and so
 * does a batch that changed everything; the tasks that were refused stay selected for another try.
 */
export function useTaskSelection(tasks) {
  const [selecting, setSelecting] = useState(false);
  const [chosen, setChosen] = useState(() => new Set());
  const open = tasks.filter((task) => task.state !== 'done');
  const stop = () => { setSelecting(false); setChosen(new Set()); };
  useEffect(() => {
    if (!selecting) return undefined;
    const onKey = (event) => { if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) { setSelecting(false); setChosen(new Set()); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selecting]);
  const toggle = (id) => setChosen((previous) => { const next = new Set(previous); if (!next.delete(id)) next.add(id); return next; });
  const everyone = open.length > 0 && open.every((task) => chosen.has(task.id));
  // A ⌘-click or ⇧-click on a row starts selecting; ⇧ takes every row from the last one picked.
  const anchor = useRef(null);
  const pick = (id, range) => {
    const ids = [...document.querySelectorAll('[data-list-row][data-task-id]')].map((row) => Number(row.dataset.taskId));
    const from = ids.indexOf(anchor.current);
    const to = ids.indexOf(id);
    anchor.current = id;
    setSelecting(true);
    if (range && from >= 0 && to >= 0) setChosen((previous) => new Set([...previous, ...ids.slice(Math.min(from, to), Math.max(from, to) + 1)]));
    else toggle(id);
  };
  return {
    selecting,
    pick,
    // Turns select mode on from somewhere with no button of its own (a page's menu); null where there are not several tasks to select.
    start: open.length > 1 ? () => setSelecting(true) : null,
    lead: (task) => (selecting ? <input type="checkbox" className="size-4" checked={chosen.has(task.id)} onChange={() => toggle(task.id)} aria-label={`Select ${task.title}`} /> : null),
    // The button that turns it on: outlined and "Select", filled in while select mode is on (pressing it ends the mode). Its checkbox icon
    // sits in the column of the rows' own checkboxes and status circles (the row's 1px border and 1rem of padding, so `pl-4`).
    startButton: open.length > 1 ? (
      <Button type="button" variant={selecting ? 'default' : 'outline'} size="sm" className="pl-4" aria-pressed={selecting} onClick={() => (selecting ? stop() : setSelecting(true))}
        title={selecting ? 'Stop selecting' : 'Select tasks to change several at once'}>
        {selecting ? <SquareCheck aria-hidden="true" /> : <Square aria-hidden="true" />} Select
      </Button>
    ) : null,
    bar: selecting ? (
      <BulkBar tasks={tasks.filter((task) => chosen.has(task.id))} everyone={everyone} onToggleAll={() => setChosen(everyone ? new Set() : new Set(open.map((task) => task.id)))}
        onFinish={(failed) => (failed.length ? setChosen(new Set(failed)) : stop())} onCancel={stop} />
    ) : null
  };
}

const SelectionContext = createContext(null);

/**
 * Lets a page put a list's Select button somewhere other than above the list (the Tasks page puts it in its filter row): wrap the button's
 * place and the list in it, give it the list's `tasks`, and the list (`TaskList`, which finds the selection here) leaves the button to `SelectButton`.
 */
export function TaskSelection({ tasks, barAtPage = false, children }) {
  const selection = useTaskSelection(tasks ?? []);
  // With `barAtPage`, the page has several lists under one Select button and puts the bar once, where it has a `SelectionBar`, not under each list.
  return <SelectionContext.Provider value={{ ...selection, barAtPage }}>{children}</SelectionContext.Provider>;
}

/** The bar of the `TaskSelection` it is in, for a page that asked for it (`barAtPage`). */
export function SelectionBar() {
  return useContext(SelectionContext)?.bar ?? null;
}

/** The Select button of the `TaskSelection` it is in (nothing when there are not several tasks to select). */
export function SelectButton() {
  return useContext(SelectionContext)?.startButton ?? null;
}

/** Starts select mode in the `TaskSelection` it is in: a function, or null. */
export function useSelectionStart() {
  return useContext(SelectionContext)?.start ?? null;
}

/** The selection a list uses: the one a page shares through `TaskSelection`, else its own. */
export function useListSelection(tasks) {
  const shared = useContext(SelectionContext);
  const own = useTaskSelection(shared ? [] : tasks);
  return { ...(shared || own), shared: Boolean(shared) };
}
