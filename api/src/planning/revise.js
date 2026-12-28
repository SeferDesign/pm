// "Ask AI to change the plan": the AI answers with changes to the plan, so everything it does not name stays as it is.
import { parseRevisionOutput, revisionRequest } from './claude.js';
import { buildContext, editBlocks } from './service.js';
import { extraAddable, placement, unitOf, unitsFor } from './units.js';
import { dayOf } from './time.js';
import { fail } from '../http-error.js';

const MINUTE = 60_000;

/**
 * Asks the AI to change the plan the way you said: it answers with changes, so everything else stays as it is. Needs the agent,
 * unless an Apple app answers with the model on its device.
 */
export async function revisePlan(deps, plan, instruction, { device = false, now = Date.now() } = {}) {
  const { store } = deps;
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, now, ignored: plan.ignored_events, pinned: plan.blocks.filter((block) => block.pinned && !block.removed) });
  if (plan.end_date < context.today) fail(409, 'That plan is for days before today, so it cannot be revised');
  if (!context.settings.use_claude) fail(409, 'AI is switched off in the planning settings');
  if (!device && !(await deps.agentOnline())) fail(409, 'Mac helper offline. Start it with `pm agent install`');
  const blocks = plan.blocks.filter((block) => !block.removed);
  const request = revisionRequest({
    days: context.days, candidates: context.candidates, addable: extraAddable(context, await unitsFor(deps, context), blocks, instruction),
    settings: context.settings, zone: context.zone, now, instruction, by: context.by, blocks
  });
  if (device) request.via = 'device';
  const updated = await store.updatePlan(plan.id, { status: 'drafting', request, instruction, note: null });
  if (!device) await store.createLaunch({ action: 'plan', title: `Revise plan ${plan.start_date}`, options: { plan_id: plan.id } });
  return updated;
}

/** Carries out the AI's changes to a plan. A block it did not name is left exactly as it is, and a locked one stays whatever it says. */
export async function applyRevision(deps, plan, output) {
  const { store } = deps;
  const context = await buildContext(deps, { kind: plan.kind, date: plan.start_date, by: plan.plan_by, ignored: plan.ignored_events, pinned: plan.blocks.filter((block) => block.pinned && !block.removed) });
  const unchanged = (note) => store.updatePlan(plan.id, { status: 'proposed', request: null, note });
  const parsed = parseRevisionOutput(output, { zone: context.zone });
  if (!parsed.ok) return unchanged(`The AI's answer could not be read (${parsed.error}), so the plan is unchanged.`);
  const live = plan.blocks.filter((block) => !block.removed);
  const editable = new Map(live.filter((block) => !block.pinned).map((block) => [block.id, block]));
  const named = new Map(parsed.changes.filter((change) => change.action !== 'add' && editable.has(change.block)).map((change) => [change.block, change]));
  const notes = parsed.changes.filter((change) => change.action !== 'add' && !editable.has(change.block) && live.some((block) => block.id === change.block))
    .map((change) => `${live.find((block) => block.id === change.block).title} is locked`);

  // What each id the AI may add stands for.
  const units = await unitsFor(deps, context);
  const offered = new Map([
    ...context.tasks.map((task) => [task.id, { id: task.id, ...unitOf(task, plan.plan_by), estimate: task.estimate_minutes ?? task.source_estimate_minutes }]),
    ...units.map((unit) => [unit.id, unit]),
    ...context.candidates.map((task) => [task.id, task]),
    ...live.map((block) => [block.task_id, { id: block.task_id, title: block.title, tasks: block.tasks }])
  ]);

  const planDayList = context.days.map((day) => day.day);
  const meetings = context.days.flatMap((day) => day.events.filter((event) => event.busy && !event.all_day));
  const problem = (change, others, was = null) => {
    const { start, end } = change;
    if (start === null || end === null || end - start < 5 * MINUTE) return 'it had no usable start and end';
    if (!planDayList.includes(dayOf(start, context.zone)) || !planDayList.includes(dayOf(end - 1, context.zone))) return 'that is not a day this plan covers';
    if (start < context.now && start !== was?.start) return 'that time has passed';
    const clash = [...meetings, ...others].find((item) => start < item.end && end > item.start);
    return clash ? `it would overlap ${clash.title}` : null;
  };

  const result = live.filter((block) => !named.has(block.id));
  let changed = 0;
  for (const [id, change] of named) {
    const block = editable.get(id);
    if (change.action === 'remove') { changed += 1; continue; }
    const why = problem(change, result, block);
    if (why) notes.push(`${block.title} was not moved: ${why}`);
    else changed += 1;
    result.push(why ? block : { ...block, start: change.start, end: change.end, reason: change.reason || block.reason });
  }
  const added = new Map();
  for (const change of parsed.changes.filter((item) => item.action === 'add')) {
    const unit = offered.get(change.task_id);
    if (!unit) { notes.push('something that is not one of yours was not added'); continue; }
    const usable = change.start !== null && change.end > change.start;
    const blocks = problem(change, result)
      ? placement(context, result, unit, usable ? Math.round((change.end - change.start) / MINUTE) : unit.estimate || context.settings.default_task_minutes)
      : [{ task_id: unit.id, title: unit.title, tasks: unit.tasks, start: change.start, end: change.end, reason: change.reason, added: true }];
    if (!blocks.length) { notes.push(`there was no time for ${unit.title}`); continue; }
    result.push(...blocks.map((block) => ({ ...block, id: null })));
    added.set(unit.id, { title: unit.title, tasks: unit.tasks });
    changed += 1;
  }

  const note = notes.length ? `${notes.slice(0, 3).join('; ')}${notes.length > 3 ? `; and ${notes.length - 3} more` : ''}.`.replace(/^./, (letter) => letter.toUpperCase()) : null;
  if (!changed) return unchanged(note || parsed.summary || 'The AI changed nothing.');
  const placed = new Set([...added].flatMap(([id, unit]) => [id, ...(unit.tasks || []).map((task) => task.id)]));
  return editBlocks(deps, plan, result, {
    units: added,
    extra: {
      status: 'proposed', request: null, note, source: plan.request?.via === 'device' ? 'device' : 'claude',
      deferred: plan.deferred.filter((item) => !placed.has(item.task_id)),
      considered: [...new Set([...(plan.considered || []), ...placed])],
      ...(parsed.summary && { summary: parsed.summary })
    }
  });
}
