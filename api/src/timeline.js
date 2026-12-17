// A project's timeline (SDC-231): a target date, dated milestones and how far along the work is. Not a risk judgement: just dates and counts.
//
// The target is pm's own (`projects.target_date`) or, when none is set, the latest one a source reports (a Linear project's target date); a date
// set in pm always wins. Milestones are pm's own (set in the project's settings) together with the ones the sources report (a GitHub milestone's
// due date, a Linear cycle's end). Progress is finished work against open work: finished tasks are purged 30 days after they were last seen
// (retireStaleTasks), so the ones already gone are counted from `task_events`, whose finished and cleared rows are kept.

import { fail } from './http-error.js';

/** A real day as "YYYY-MM-DD" (a date or a longer timestamp is cut to its day), or null. */
export function dayOf(value) {
  const text = String(value ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T12:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? null : text;
}

/** Done and open counts, and the share done (null when the project has no tasks at all). */
export function progressOf({ done = 0, open = 0 } = {}) {
  const [finished, remaining] = [Number(done) || 0, Number(open) || 0];
  const total = finished + remaining;
  return { done: finished, open: remaining, total, percent: total ? Math.round((finished / total) * 100) : null };
}

/**
 * What a project says about its timeline, from its own row and its marks (`{ id, source, kind, name, due_date, url }`, from pm or a source):
 * `target_date` (the day to draw), `own_target_date` (pm's, what the edit form changes), `target_date_source` ('pm', a source, or null),
 * `start_date` (the day it was made in pm), `milestones` (by day) and `progress`.
 */
export function presentTimeline(project, { marks = [], progress = null } = {}) {
  const own = dayOf(project.target_date);
  const fromSource = marks.filter((mark) => mark.kind === 'target' && dayOf(mark.due_date)).sort((left, right) => String(right.due_date).localeCompare(String(left.due_date)))[0] ?? null;
  const milestones = marks.filter((mark) => mark.kind === 'milestone' && dayOf(mark.due_date))
    .map((mark) => ({ id: mark.source === 'pm' ? Number(mark.id) : null, name: mark.name, date: dayOf(mark.due_date), source: mark.source, url: mark.url ?? null }))
    .sort((left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name));
  return {
    target_date: own ?? dayOf(fromSource?.due_date),
    own_target_date: own,
    target_date_source: own ? 'pm' : fromSource ? fromSource.source : null,
    start_date: dayOf(project.created_at),
    milestones,
    progress: progressOf(progress ?? {})
  };
}

/** A milestone as it is asked for: `{ name, date }`, stored as `{ name, due_date }`; a 400 for what is missing or not a day. */
export function milestoneInput(body, { creating }) {
  const input = {};
  if (body.name !== undefined || creating) input.name = String(body.name ?? '').trim().slice(0, 255) || fail(400, 'A milestone needs a name');
  if (body.date !== undefined || creating) input.due_date = dayOf(body.date) || fail(400, 'A milestone needs a day, as YYYY-MM-DD');
  return input;
}
