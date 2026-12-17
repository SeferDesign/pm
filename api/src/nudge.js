// A chaser for a task you are waiting on: the AI (run by `pm agent`, like the notes' summaries) writes the short message you would send to
// whoever it waits on, from the task, who it waits on and how long it has been. You edit it and copy it; pm sends nothing. When the AI cannot
// run, `fallbackNudge` is a plain template, so the Waiting-on sweep's Nudge always has something to start from.

export const nudgeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['message'],
  properties: {
    message: { type: 'string', description: 'The message to send, plain text, ready to paste.' }
  }
};

const nudgeSystem = `You write a short follow-up message for a freelancer to send to someone they are waiting on.
You are given the task, who it is waiting on (as the freelancer wrote it, e.g. "Dana at Acme"), when they started waiting and when they planned to follow up.
Write the message the freelancer would send, in their voice (first person), friendly and plain, no more than 80 words.
Say what you are waiting for in specific terms from the task, and make it easy to answer. Do not nag, apologise or invent facts, dates, prices or names that are not given.
Address the person named; if nobody is named, start with a plain "Hi,". No subject line and no sign-off with a name. Plain text only, no Markdown.`;

/** How much of a task's description the AI is given. */
const bodyLimit = 1500;
/** The longest message kept. */
export const nudgeLimit = 2000;

const day = (value) => String(value ?? '').slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${day(to)}T12:00:00Z`) - Date.parse(`${day(from)}T12:00:00Z`)) / 86_400_000);
const clean = (value) => String(value ?? '').replace(/\r\n/g, '\n').trim();

/** The request the agent hands to the AI for a task's chaser. `today` is a day like 2026-12-17. */
export function nudgeRequest({ task, today, model = null }) {
  const body = clean(task.body);
  const since = task.hold_since ? daysBetween(task.hold_since, today) : null;
  const over = task.follow_up_on ? daysBetween(task.follow_up_on, today) : null;
  const lines = [
    `Task: ${task.title}`,
    task.client_name ? `Client: ${task.client_name}${task.project_name ? `, project ${task.project_name}` : ''}` : null,
    `Waiting on: ${clean(task.hold_note) || '(nobody is named)'}`,
    since !== null && since >= 0 ? `Waiting for ${since} ${since === 1 ? 'day' : 'days'}` : null,
    over !== null && over > 0 ? `The follow-up was planned ${over} ${over === 1 ? 'day' : 'days'} ago` : null,
    body ? ['', 'What the task says:', '"""', body.length > bodyLimit ? `${body.slice(0, bodyLimit)}…` : body, '"""'].join('\n') : null
  ].filter((line) => line !== null);
  return { system: nudgeSystem, prompt: lines.join('\n'), schema: nudgeSchema, model };
}

/** The message in an AI answer: trimmed, capped, or an empty string when there is none. */
export function readNudge(output) {
  return clean(output?.message).slice(0, nudgeLimit);
}

/** The first name or word of who a task waits on ("Dana at Acme" is "Dana"), or null when nobody is named. */
const firstName = (note) => clean(note).split(/\s+/)[0]?.replace(/[,;:.]+$/, '') || null;

/** A plain chaser, for when the AI cannot write one. */
export function fallbackNudge(task) {
  const name = firstName(task.hold_note);
  return `${name ? `Hi ${name}` : 'Hi'},\n\nJust checking in on "${clean(task.title)}". Do you have an update, or is there anything you need from me to move it along?\n\nThanks!`;
}
