// Scope a project: a brief, an email or a call transcript goes to AI (run by `pm agent`, like tasks from a note), which proposes a project with
// milestones and tasks. Nothing is made from here: the answer is only read, cleaned and shown, and you edit it before pm creates anything
// (routes/workflows.js).
import { sameWork } from './pm-notes.js';
import { dayOf } from './timeline.js';

/** How much text AI may be sent: as much as tasks from a note, about an hour of transcript. */
export const scopeLimit = 100000;
const mostTasks = 40;
const mostMilestones = 10;
const openTitlesKept = 100;

/** The rough sizes a task is estimated in, and the minutes each is. The same as the web and Apple apps' XS to XL. */
export const scopeSizes = { XS: 15, S: 45, M: 60, L: 120, XL: 240 };

export const scopeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['project', 'milestones', 'tasks'],
  properties: {
    project: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'A short project name, under 60 characters.' },
        description: { type: 'string', description: 'Plain text, no Markdown: one or two sentences on what the project is for.' },
        target_date: { type: 'string', description: 'The day the whole project is due as YYYY-MM-DD, only when the text gives or clearly implies one. Empty otherwise.' }
      }
    },
    milestones: {
      type: 'array',
      maxItems: mostMilestones,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'date'],
        properties: {
          name: { type: 'string', description: 'A short name for a point in the project worth marking ("Design signed off", "Launch").' },
          date: { type: 'string', description: 'The day it should be reached, as YYYY-MM-DD, in the future.' }
        }
      }
    },
    tasks: {
      type: 'array',
      maxItems: mostTasks,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'estimate'],
        properties: {
          title: { type: 'string', description: 'A short, imperative task title, under 120 characters.' },
          body: { type: 'string', description: 'Markdown: what the task involves and when it is done. Empty when the title says it all.' },
          estimate: { type: 'string', enum: Object.keys(scopeSizes), description: 'XS 15 minutes, S 45 minutes, M 1 hour, L 2 hours, XL 4 hours. Split anything longer than XL into tasks.' },
          due_date: { type: 'string', description: 'The day to have it done as YYYY-MM-DD, in the future, never after its milestone. Empty when there is no reason for a date.' },
          milestone: { type: 'string', description: 'The name of the milestone this task leads to, exactly as written in milestones. Empty when it belongs to none.' }
        }
      }
    }
  }
};

const scopeSystem = `You scope a piece of client work for a freelancer who runs their projects in a task tracker. You are given a brief, an email thread or
a call transcript (a transcript is machine-made: ignore mis-hearings), and you propose the project: its name and description, the milestones worth
marking, and the tasks that deliver it.
Work from what the text asks for and agrees, and never invent scope, people or prices. When it is vague, propose the smallest sensible set of tasks
that gets the work done, in the order they would be done, rather than padding it. Where the text leaves out an obvious step the work needs (a review,
a handover), include it. Titles are short and imperative ("Draft the homepage layout"); a body is Markdown with the detail the task needs (what is
included, links and numbers the text gives, how to tell it is done) and is empty when the title says it all. Never restate the project or client in a body.
Estimates are rough sizes for one person: XS 15 minutes, S 45 minutes, M 1 hour, L 2 hours, XL 4 hours; split anything bigger than XL into tasks.
Dates: use only days in the future, counted from today's date given in the request. When the text gives deadlines, use them and work back from them for
the milestones and the tasks' due dates. When it gives none, propose a sensible spread of milestones and leave due dates empty, rather than inventing
urgency. A task's due date is never after its milestone's. A milestone is something worth marking (a delivery, a sign-off, a launch), usually between two and six.
Group each task under the milestone it leads to, naming it exactly as in the milestones list, or leave that empty.
When you are adding to an existing project, its open tasks are listed: do not propose any of them again, and fit the new work around its milestones.`;

const list = (items) => items.map((item) => `- ${item}`).join('\n');

/**
 * The request the agent hands to AI. `today` is the day in the person's time zone; `client` and `project` (with its open task titles and
 * `milestones`) are context when they are known.
 */
export function scopeRequest({ text, today, client = null, project = null, openTitles = [], milestones = [], model = null }) {
  const lines = [
    `Today is ${today}.`,
    client ? `Client: ${client.name}` : null,
    project ? `Adding to the existing project: ${project.name}${project.description ? `\nWhat it is: ${project.description}` : ''}` : 'This is a new project.',
    project && milestones.length ? `Its milestones so far:\n${list(milestones.map((mark) => `${mark.name} (${mark.date})`))}` : null,
    project && openTitles.length ? `Its open tasks (do not propose these again):\n${list(openTitles.slice(0, openTitlesKept))}` : null,
    '',
    'The text to scope:',
    '"""',
    text,
    '"""'
  ].filter((line) => line !== null);
  return { system: scopeSystem, prompt: lines.join('\n'), schema: scopeSchema, model };
}

const clean = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);

/**
 * An AI answer, cleaned up: `{ project: { name, description, target_date }, milestones: [{ name, date }], tasks: [{ title, body,
 * estimate_minutes, due_date, milestone }] }`. Titles are trimmed and capped, the same work listed once, a size becomes minutes, a day that is not
 * a real one or is before `today` is dropped (a milestone with no day goes with it), and a task's milestone is kept only when it names one that
 * is kept. The milestones are by day, and a task's due date is never after its milestone's.
 */
export function readScope(output, { today }) {
  const future = (value) => { const day = dayOf(value); return day && day >= today ? day : null; };
  const named = new Map();
  for (const item of Array.isArray(output?.milestones) ? output.milestones : []) {
    const name = clean(item?.name, 255);
    const date = future(item?.date);
    if (name && date && !named.has(name.toLowerCase())) named.set(name.toLowerCase(), { name, date });
  }
  const milestones = [...named.values()].sort((left, right) => left.date.localeCompare(right.date) || left.name.localeCompare(right.name)).slice(0, mostMilestones);
  const byName = new Map(milestones.map((mark) => [mark.name.toLowerCase(), mark]));
  const seen = new Set();
  const tasks = [];
  for (const item of Array.isArray(output?.tasks) ? output.tasks : []) {
    const title = clean(item?.title, 500);
    const key = sameWork(title) || title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    const mark = byName.get(clean(item?.milestone, 255).toLowerCase()) ?? null;
    let due = future(item?.due_date);
    if (due && mark && due > mark.date) due = mark.date;
    tasks.push({ title, body: String(item?.body ?? '').trim(), estimate_minutes: scopeSizes[String(item?.estimate ?? '').toUpperCase()] ?? null, due_date: due, milestone: mark?.name ?? null });
  }
  const project = output?.project ?? {};
  return {
    project: { name: clean(project.name, 120), description: String(project.description ?? '').trim(), target_date: future(project.target_date) },
    milestones,
    tasks: tasks.slice(0, mostTasks)
  };
}
