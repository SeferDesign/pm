// AI drafts for the Workflows: a short text the person edits before using it (a recap email to a meeting's attendees, a status note for a
// client, an "I'm away" message). Like the tasks AI finds in a note, a draft is asked for with a launch that `pm agent` runs on the Mac
// (`action: 'ai'`, with `purpose` saying what it is for), and read back from `GET /workflows/drafts/:launch`. Nothing is sent or saved by it.
import { loadPlanning } from '../planning/settings.js';

export const draftPurposes = ['meeting-recap', 'handoff-note', 'away-message'];

export const draftSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['body'],
  properties: {
    subject: { type: 'string', description: 'A short subject line, for an email. Empty for text that has none.' },
    body: { type: 'string', description: 'The text itself, in plain Markdown, ready to edit.' }
  }
};

/** What `pm agent` is asked: the instructions, the material and the shape of the answer. */
export const draftRequest = ({ system, prompt, model = null }) => ({ system, prompt, schema: draftSchema, model });

/** An AI answer, cleaned up: the subject on one line, the text trimmed. */
export function readDraft(output) {
  return {
    subject: String(output?.subject ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
    body: String(output?.body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 20000)
  };
}

/** The most of a note, or any material, a draft is asked from (about 100,000 characters, as tasks from a note). */
export const draftLimit = 100000;

/**
 * Asks `pm agent` for a draft. `build(model)` makes the request (see `draftRequest`) for the model the person chose in their planning
 * settings; `ref` says what it is about (a note id, a client slug) for whoever reads the answer. Returns the launch.
 */
export async function createDraft({ store, agentStatus, userId = null, purpose, title, projectId = null, ref = null, build }) {
  if (!draftPurposes.includes(purpose)) throw Object.assign(new Error(`Unknown draft: ${purpose}`), { status: 400 });
  if (!(await agentStatus()).ai_online) throw Object.assign(new Error('AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`'), { status: 409 });
  const planning = await loadPlanning(store, userId).catch(() => ({}));
  return store.createLaunch({ projectId, action: 'ai', title, options: { purpose, draft: true, ref, request: build(planning.claude_model || null) } });
}
