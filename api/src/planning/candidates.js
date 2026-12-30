// Which tasks belong in a plan, and why. Late, in-progress, planned and due-soon work only: the rest of the backlog is
// not offered unless you add it by hand.
import { addDays } from './time.js';
import { holdOf } from '../holds.js';

const priorityBonus = (priority) => {
  const text = String(priority || '').toLowerCase();
  if (text === 'urgent') return 30;
  if (text === 'high') return 20;
  if (text === 'medium' || text === 'normal') return 5;
  return 0;
};

const daysBetween = (from, to) => Math.round((new Date(`${to}T12:00:00Z`) - new Date(`${from}T12:00:00Z`)) / 86_400_000);

/**
 * The tasks worth planning for `days` (sorted days of the range), best first, each with a score and the reasons for it.
 * `today` is the day it is now (a task late "today" is late even when you plan next week).
 */
export function rankCandidates(tasks, { days, today, limit = 40 }) {
  const first = days[0];
  const last = days.at(-1);
  const soon = addDays(last, 2);
  const found = [];
  for (const task of tasks) {
    if (task.state === 'done' || task.kind === 'pr') continue;
    let score = 0;
    const why = [];
    // With someone else (the client, say): not yours to work on. It comes back when its follow-up day does.
    const waiting = (task.hold ?? holdOf(task)) === 'waiting';
    if (waiting && !(task.follow_up_on && task.follow_up_on <= last)) continue;
    const planned = waiting ? null : task.planned_for;
    const due = waiting ? null : task.due_date;
    if (waiting) {
      score += 100;
      why.push(task.snoozed ? 'snooze ended' : `time to follow up${task.hold_note ? ` with ${task.hold_note}` : ''}`);
    }
    const lateDue = due && due < first;
    const missedPlan = planned && planned < first;
    if (lateDue || missedPlan) {
      const late = Math.max(daysBetween(lateDue ? due : planned, today > first ? today : first), 1);
      score += 140 + Math.min(late, 30) * 2;
      why.push(lateDue ? `${late} ${late === 1 ? 'day' : 'days'} overdue` : 'planned earlier and not done');
    }
    if (planned && planned >= first && planned <= last) {
      score += 90;
      why.push(`you planned it for ${planned}`);
    }
    if (due && due >= first && due <= last) {
      score += 70;
      why.push(`due ${due}`);
    } else if (due && due > last && due <= soon) {
      score += 25;
      why.push(`due ${due}`);
    }
    if (task.state === 'active') {
      score += 60;
      why.push('in progress');
    }
    if (task.focus) {
      score += 45;
      why.push('focus');
    }
    if (!score) continue;
    // Waiting on something else that is still open: it can't be worked yet, so it ranks below what can (a late one still shows).
    const blockers = Array.isArray(task.blocked_by) ? task.blocked_by : [];
    if (blockers.length) {
      score -= 100;
      why.push(`blocked by ${blockers.map((blocker) => blocker.id).join(', ')}`);
      if (score <= 0) continue;
    }
    score += priorityBonus(task.priority);
    if (priorityBonus(task.priority) >= 20) why.push(`${String(task.priority).toLowerCase()} priority`);
    const estimate = task.estimate_minutes ?? task.source_estimate_minutes ?? null;
    found.push({
      id: task.id, title: task.title, client: task.client_name || null, project: task.project_name || null, client_id: task.client_id ?? null, client_abbreviation: task.client_abbreviation ?? null, client_color: task.client_color ?? null, project_id: task.project_id ?? null, state: task.state,
      due, planned, priority: task.priority || null, source: task.source, url: task.url || null,
      estimate, estimated: estimate === null, subtasks: Number(task.subtask_count || 0),
      // No estimate and no subtasks: its time can stretch or shrink to the gap it is planned in.
      flexible: estimate === null && !Number(task.subtask_count || 0), score, why
    });
  }
  return found.sort((a, b) => b.score - a.score || String(a.due || '9').localeCompare(String(b.due || '9')) || a.id - b.id).slice(0, limit);
}

/** "Client - project": what a block is called on the calendar when you plan by project. */
export const projectLabel = ({ client, project }) => [client, project].filter(Boolean).join(' - ') || 'Other work';

const earliest = (values) => values.filter(Boolean).sort()[0] || null;

/**
 * Plans by project: the ranked tasks of one project become one item, named "Client - project", that carries its tasks. A
 * block for it is time on the project, not on one task. Tasks without a project are grouped under their client. The item
 * keeps the id of the project's best task (so it can be told apart and checked like any task) and lists the others.
 */
export function groupByProject(candidates, { defaultMinutes, maxMinutes }) {
  const groups = new Map();
  for (const task of candidates) {
    const key = task.project_id ? `p${task.project_id}` : `c${task.client_id ?? task.client ?? 0}`;
    groups.set(key, [...(groups.get(key) || []), task]);
  }
  const units = [...groups.values()].map((tasks) => {
    const [lead] = tasks; // candidates arrive best first
    const minutes = tasks.reduce((sum, task) => sum + (task.estimate ?? defaultMinutes), 0);
    return {
      id: lead.id, title: projectLabel(lead), client: lead.client, project: lead.project, client_id: lead.client_id, client_abbreviation: lead.client_abbreviation ?? null, client_color: lead.client_color ?? null, project_id: lead.project_id,
      state: tasks.some((task) => task.state === 'active') ? 'active' : lead.state,
      due: earliest(tasks.map((task) => task.due)), planned: earliest(tasks.map((task) => task.planned)), priority: lead.priority,
      source: lead.source, url: null, rhythm: lead.rhythm ?? null,
      estimate: Math.min(minutes, maxMinutes), estimated: tasks.every((task) => task.estimated),
      flexible: tasks.length === 1 && tasks[0].flexible,
      score: Math.max(...tasks.map((task) => task.score)) + Math.min((tasks.length - 1) * 2, 10),
      why: [...new Set(tasks.flatMap((task) => task.why))],
      tasks: tasks.slice(0, 8).map((task) => ({ id: task.id, title: task.title, due: task.due, state: task.state, url: task.url }))
    };
  });
  return units.sort((a, b) => b.score - a.score || String(a.due || '9').localeCompare(String(b.due || '9')) || a.id - b.id);
}

/**
 * Every project (or, for a task with none, client) that has work to plan, whether or not it ranks: what "add a project" offers,
 * so a project the plan has not weighed can still be put in it. Each item is a project's unit as `groupByProject` makes it, with
 * `task_ids` (all of its open tasks, not only the ones it lists), best task first: in progress, then the soonest due date.
 */
export function projectUnits(tasks, { defaultMinutes, maxMinutes }) {
  const open = tasks
    .filter((task) => task.state !== 'done' && task.kind !== 'pr' && (task.hold ?? holdOf(task)) !== 'waiting')
    .map((task) => {
      const estimate = task.estimate_minutes ?? task.source_estimate_minutes ?? null;
      return {
        id: task.id, title: task.title, client: task.client_name || null, project: task.project_name || null, client_id: task.client_id ?? null, client_abbreviation: task.client_abbreviation ?? null, client_color: task.client_color ?? null, project_id: task.project_id ?? null,
        state: task.state, due: task.due_date || null, planned: task.planned_for || null, priority: task.priority || null, source: task.source, url: task.url || null,
        estimate, estimated: estimate === null, flexible: estimate === null && !Number(task.subtask_count || 0), score: 0, why: ['added by you']
      };
    })
    .sort((a, b) => (b.state === 'active') - (a.state === 'active') || String(a.due || '9').localeCompare(String(b.due || '9')) || a.id - b.id);
  const groups = new Map();
  for (const task of open) {
    const key = task.project_id ? `p${task.project_id}` : `c${task.client_id ?? task.client ?? 0}`;
    groups.set(key, [...(groups.get(key) || []), task]);
  }
  return [...groups.values()]
    .map((tasks) => ({ ...groupByProject(tasks, { defaultMinutes, maxMinutes })[0], task_ids: tasks.map((task) => task.id) }))
    .sort((a, b) => projectLabel(a).localeCompare(projectLabel(b)) || a.id - b.id);
}

/** Whose work a plan's block is, for its name and color: its task's client, or none once the task is no longer one to plan. */
export function blockClient(tasks, taskId) {
  const task = tasks.find((item) => item.id === taskId);
  return { client: task?.client_name ?? null, client_abbreviation: task?.client_abbreviation ?? null, client_color: task?.client_color ?? null };
}

// A block for a project or client with no task to hang it on has an id below zero that names which: even for a project, odd for a client.
export const projectBlockId = (projectId) => -2 * projectId;
export const clientBlockId = (clientId) => -(2 * clientId + 1);
export const projectOfBlockId = (id) => (id < 0 && id % 2 === 0 ? -id / 2 : null);

/**
 * Every active client and active project, whether or not it has work: what can be put in a plan by hand, or asked of the AI. Planned
 * by project, one with open work is that work (as `projectUnits` makes it); one without, and any in a plan by task, is time on its name.
 */
export function addableUnits({ clients, projects, tasks, by, defaultMinutes, maxMinutes }) {
  const work = new Map((by === 'project' ? projectUnits(tasks, { defaultMinutes, maxMinutes }) : []).map((unit) => [unit.project_id ? `p${unit.project_id}` : `c${unit.client_id ?? 0}`, unit]));
  const active = new Map(clients.filter((client) => client.status === 'active').map((client) => [client.id, client]));
  const units = [
    ...[...active.values()].map((client) => ({ key: `c${client.id}`, id: clientBlockId(client.id), client, project: null })),
    ...projects.filter((project) => project.status === 'active' && active.has(project.client_id))
      .map((project) => ({ key: `p${project.id}`, id: projectBlockId(project.id), client: active.get(project.client_id), project }))
  ].map(({ key, id, client, project }) => {
    const found = work.get(key);
    return {
      key, blockId: id, client_id: client.id, project_id: project?.id ?? null, client: client.name, client_abbreviation: client.abbreviation ?? null, project: project?.name ?? null, client_color: client.color ?? null,
      id: found?.id ?? id, title: projectLabel({ client: client.name, project: project?.name }), tasks: found?.tasks, task_ids: found?.task_ids ?? [],
      estimate: found?.estimate ?? defaultMinutes
    };
  });
  return units.sort((a, b) => a.title.localeCompare(b.title));
}
