// Tasks AI proposes from a note, as the pages that show them hold them (the highlight dialog and a meeting's follow-through share these).
import { supportsDueDate } from './destinations.js';

/** A suggestion from `GET /notes/pm/suggestions/:launch`, as a row to edit. Kept (ticked) unless `keep` says otherwise. */
export function proposalFrom(suggestion, id, { keep = true } = {}) {
  return {
    ...suggestion, id, body: suggestion.body || '', keep, preview: false, custom: false, projectId: '', destination: '',
    // Hints the note itself gave (a meeting's follow-through asks for them): kept as plain values you can change or clear.
    due: suggestion.due_date || '', waitingOn: suggestion.waiting_on || '', followUp: ''
  };
}

/** The body of `POST /tasks` for a proposal, made in `projectId` at `chosen` (a place from the project's destinations, or null). */
export function newTaskBody(task, projectId, chosen) {
  return {
    project: Number(projectId), title: task.title.trim(), ...(task.body?.trim() && { body: task.body }),
    ...(task.due && supportsDueDate(chosen) && { due_date: task.due }),
    ...(chosen && { destination: { source: chosen.source, kind: chosen.kind, id: chosen.id } })
  };
}

/** The body of the `PATCH /tasks/:id` that marks a created task as waiting on someone, or null when it is not. */
export function holdBody(task) {
  const who = (task.waitingOn || '').trim();
  if (!who) return null;
  return { status: 'waiting', waiting_on: who, ...(task.followUp && { follow_up_on: task.followUp }) };
}
