// Scope a project (the review screen): what AI proposed, as the drafts you edit, grouped under their milestones, and what to send once you confirm.
import { durationText } from './format.js';

/** The proposal (`GET /workflows/scope/:launch`) as drafts to edit. A task points at its milestone by the milestone's id, so renaming one keeps its tasks. */
export function draftsFrom(proposal) {
  const milestones = proposal.milestones.map((mark, at) => ({ id: `m${at}`, keep: true, name: mark.name, date: mark.date }));
  const idOf = new Map(milestones.map((mark) => [mark.name, mark.id]));
  return {
    name: proposal.project.name || '',
    description: proposal.project.description || '',
    targetDate: proposal.project.target_date || '',
    milestones,
    tasks: proposal.tasks.map((task, at) => ({
      id: at, keep: true, title: task.title, body: task.body || '', minutes: task.estimate_minutes ?? null, due: task.due_date || '',
      milestone: idOf.get(task.milestone) || '', preview: false
    }))
  };
}

/** The milestones that will be made: kept, with a name and a day, by day. */
export const keptMilestones = (milestones) => milestones.filter((mark) => mark.keep && mark.name.trim() && mark.date).sort((left, right) => left.date.localeCompare(right.date));

/** The tasks that will be made: kept, with a title. */
export const keptTasks = (tasks) => tasks.filter((task) => task.keep && task.title.trim());

/**
 * The tasks under their milestones, in date order, then the ones under none: `[{ milestone, items: [{ task, index }] }]`. A group with no tasks
 * is left out. A task whose milestone was removed or unticked goes under none.
 */
export function groupTasks(tasks, milestones) {
  const live = keptMilestones(milestones);
  const groups = live.map((milestone) => ({ milestone, items: [] }));
  const loose = { milestone: null, items: [] };
  tasks.forEach((task, index) => {
    const group = groups.find((item) => item.milestone.id === task.milestone);
    (group || loose).items.push({ task, index });
  });
  return [...groups, loose].filter((group) => group.items.length);
}

/** "12 tasks · 46h estimated" for the ones that will be made. */
export function summaryText(tasks) {
  const list = keptTasks(tasks);
  const minutes = list.reduce((sum, task) => sum + (task.minutes || 0), 0);
  return `${list.length} task${list.length === 1 ? '' : 's'}${minutes ? ` · ${durationText(minutes)} estimated` : ''}`;
}

/** What one task is sent as (`POST /tasks`), without its project and place: a due date only where the place has them. */
export const taskBody = (task, { dueAllowed }) => ({
  title: task.title.trim(), ...(task.body?.trim() && { body: task.body }), ...(task.minutes && { estimate_minutes: task.minutes }), ...(task.due && dueAllowed && { due_date: task.due })
});
