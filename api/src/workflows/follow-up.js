// Meeting follow-through (a Workflow): after a meeting note, AI proposes action items and a recap email; the person ticks the ones to make
// into tasks and edits the email. Nothing here makes a task or sends a message: it only asks (`pm agent` runs the AI) and reads back.
import { draftLimit, draftRequest } from './drafts.js';
import { noteTasksSchema, noteTasksSystem } from '../pm-notes.js';

/** The people named on the note's `**Attendees:**` line, as written (comma, semicolon or "and" apart). */
export function meetingAttendees(content) {
  const line = String(content ?? '').match(/^\*\*Attendees:\*\*[ \t]*(.*)$/mi)?.[1] ?? '';
  return line.split(/\s*(?:,|;|\band\b|&)\s*/i).map((name) => name.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 30);
}

/** The day the note says the meeting was on (`**Date:**`), when it is a day. */
export function meetingDate(content) {
  const day = String(content ?? '').match(/^\*\*Date:\*\*[ \t]*(\d{4}-\d{2}-\d{2})/mi)?.[1] ?? null;
  return day && !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) ? day : null;
}

const followUpTasksSchema = {
  ...noteTasksSchema,
  properties: {
    tasks: {
      ...noteTasksSchema.properties.tasks,
      items: {
        ...noteTasksSchema.properties.tasks.items,
        properties: {
          ...noteTasksSchema.properties.tasks.items.properties,
          due_date: { type: 'string', description: 'YYYY-MM-DD, only when the note names a day or a deadline for this task (resolve "Friday" or "next week" from the meeting date). Empty otherwise.' },
          waiting_on: { type: 'string', description: 'The name of the person who owes this to the note-taker (waiting for their reply, their file, their decision). Empty when the note-taker does the work, and when no one is named.' }
        }
      }
    }
  }
};

const followUpSystem = `${noteTasksSystem}
These are the notes of a meeting. Also say, per task, when the notes name a day or deadline for it (due_date, as YYYY-MM-DD, worked out from the
meeting's date) and, when the work is somebody else's to deliver to the note-taker ("Dana will send the logos"), who that is (waiting_on). A task
the note-taker does has no waiting_on. Leave both empty when the notes do not say.`;

/** What `pm agent` is asked to propose the meeting's action items. `today` is the meeting's day (or today) for dates like "Friday". */
export function followUpTasksRequest({ note, project = null, meetingDay, model = null }) {
  const lines = [
    `Note: ${note.title}`,
    `Meeting date: ${meetingDay}`,
    project ? `Project: ${project.name}${project.client_name ? ` (client ${project.client_name})` : ''}` : null,
    '',
    'Passage (the whole note):',
    '"""',
    String(note.content ?? '').trim(),
    '"""'
  ].filter((line) => line !== null);
  return { system: followUpSystem, prompt: lines.join('\n'), schema: followUpTasksSchema, model };
}

const recapSystem = `You write the follow-up email a person sends after a meeting, from their own notes of it.
Write as the person who took the notes, to the attendees: a short thank-you, what was decided, then who is doing what next (the action items), and a
closing line. Plain Markdown, no heading, short paragraphs and a simple list. Use only what the notes say: never invent decisions, dates or
commitments, and leave a section out when the notes have nothing for it. Give a subject line of a few words naming the meeting. Do not sign it.`;

/** What `pm agent` is asked for the recap email. */
export function recapRequest({ note, attendees = [], clientName = null, model = null }) {
  const lines = [
    `Meeting: ${note.title}`,
    clientName ? `Client: ${clientName}` : null,
    attendees.length ? `Attendees: ${attendees.join(', ')}` : null,
    '',
    'Notes:',
    '"""',
    String(note.content ?? '').trim().slice(0, draftLimit),
    '"""'
  ].filter((line) => line !== null);
  return draftRequest({ system: recapSystem, prompt: lines.join('\n'), model });
}
