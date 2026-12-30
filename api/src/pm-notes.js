// Notes: a kind of thing pm keeps, like tasks. A note is tied to a client, a project, a task, or nothing (standalone); a
// task's note is also its project's and client's, so it shows on all three. pm's database holds the notes, so they can be
// written anywhere (web, Mac, iPhone, iPad, `pm note`) without the Mac on. `pm agent` keeps a copy as files in
// `~/.pm/notes/` and brings back what you change there. The files follow the ties:
//
//   Acme Co/Site rebuild/SDC-19 Kickoff.md   a note on task SDC-19 of Acme Co's "Site rebuild" project
//   Acme Co/Site rebuild/Kickoff.md          a note on the project
//   Acme Co/Ideas.md                         a note on the client
//   Scratch.md                               a standalone note
//
// Retying a note moves its file. A file made on the Mac is tied by its folders (client, then project, by name or slug).
// Each save bumps a note's version; a save that names an older version is refused (409), so two editors (or the agent
// and you) never overwrite each other's changes unseen.
import { createHash } from 'node:crypto';
import { noteTitle, slugify } from './sources/markdown.js';

export const noteLimits = { bytes: 1024 * 1024, path: 400 };

export const contentHash = (content) => createHash('sha256').update(String(content)).digest('hex');

/** A note path: relative, markdown, no hidden or `..` parts. Null when it isn't one. */
export function cleanPmNotePath(value) {
  if (typeof value !== 'string') return null;
  const parts = value.trim().replace(/\\/g, '/').split('/').map((part) => part.trim());
  if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.') || /[\0:*?"<>|]/.test(part))) return null;
  if (!parts.at(-1).toLowerCase().endsWith('.md') || parts.at(-1).length <= 3) return null;
  const clean = parts.join('/');
  return clean.length > noteLimits.path ? null : clean;
}

/** A name that is safe as one part of a path (a title, a client's name). */
export function fileSafe(name) {
  return String(name || '').replace(/[/\\\0:*?"<>|#]+/g, '-').replace(/^[.\s]+|\s+$/g, '').replace(/\s+/g, ' ').slice(0, 80);
}

/** A task's short name for a file: SDC-19, site-12 (GitHub's repo#12), a ClickUp id. */
export function taskKey(task) {
  return fileSafe(String(task?.external_id || '').split('/').pop()) || (task?.id ? `task-${task.id}` : '');
}

/** The folders a note's ties put it in: client, then project. */
export function folderFor({ client = null, project = null } = {}) {
  return [client && fileSafe(client.name), client && project && fileSafe(project.name)].filter(Boolean);
}

/** The file name for a note: its title, with its task's key in front for a task's note. */
export function fileNameFor(title, task = null) {
  const name = fileSafe(title) || 'Untitled';
  const key = task ? taskKey(task) : '';
  return `${key && !name.startsWith(key) ? `${key} ${name}` : name}.md`;
}

/** Where a note goes, from its ties and file name. */
export function pathFor(ties, fileName) {
  return [...folderFor(ties), fileName].join('/');
}

/** `Name.md`, else `Name 2.md`, `Name 3.md`… whichever is not taken. */
export function freePath(wanted, taken) {
  if (!taken.has(wanted.toLowerCase())) return wanted;
  const stem = wanted.replace(/\.md$/i, '');
  for (let index = 2; ; index += 1) {
    const candidate = `${stem} ${index}.md`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

const matches = (folder, item) => slugify(folder) === item.slug || slugify(folder) === slugify(item.name);

/** The client and project a file's folders name, if any (for a file made on the Mac). */
export function placeNote(notePath, clients, projects) {
  const folders = notePath.split('/').slice(0, -1);
  const client = folders[0] ? clients.find((item) => matches(folders[0], item)) || null : null;
  const project = client && folders[1] ? projects.find((item) => item.client_id === client.id && matches(folders[1], item)) || null : null;
  return { client, project };
}

/** "Name (conflict 2026-12-09).md": what the agent keeps beside pm's version when a note changed on both sides. */
export const isConflictCopy = (notePath) => /\(conflict \d{4}-\d{2}-\d{2}( \d+)?\)\.md$/i.test(String(notePath || ''));

/** The note a conflict copy was made from: "Name (conflict 2026-12-09).md" → "Name.md" (same folder). */
export const conflictOriginalPath = (notePath) => String(notePath || '').replace(/ \(conflict \d{4}-\d{2}-\d{2}( \d+)?\)\.md$/i, '.md');

// A checklist item, as one line of a note starts it: a bullet, then its box. Counted as these exact pieces of text (not by reading the
// Markdown) so the database can count them in a list without loading every note's text: see `checkCountsSql`.
export const checkTokens = {
  open: ['- [ ]', '* [ ]', '+ [ ]'],
  done: ['- [x]', '- [X]', '* [x]', '* [X]', '+ [x]', '+ [X]']
};

/** How many checklist boxes a note's text has, and how many are ticked: `{ done, total }`, or null when it has none. */
export function checkCounts(content) {
  const text = String(content ?? '');
  const count = (tokens) => tokens.reduce((sum, token) => sum + text.split(token).length - 1, 0);
  const done = count(checkTokens.done);
  const total = done + count(checkTokens.open);
  return total ? { done, total } : null;
}

/** The same count, in SQL: two columns (`check_open`, `check_done`) for a list that carries only the start of each note's text. */
export function checkCountsSql(column = 'content') {
  const count = (tokens) => tokens.map((token) => `((LENGTH(${column}) - LENGTH(REPLACE(${column}, '${token}', ''))) / ${token.length})`).join(' + ');
  return `(${count(checkTokens.open)}) AS check_open, (${count(checkTokens.done)}) AS check_done`;
}

/**
 * Whether the file on your Mac has this version of a note: 'synced', or 'waiting' for the next sync. `synced` is what
 * the agent last reported ({ noteId: version }); null when no agent has reported, so nothing is known.
 */
export function macSync(note, synced) {
  if (!synced || note.deleted) return null;
  return synced[note.id] === note.version ? 'synced' : 'waiting';
}

/** What the agent reports after a sync, cleaned up for storing: counts, a short summary, the error, and the map of versions. */
export function readSyncReport(body, now = new Date()) {
  const count = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
  const synced = {};
  for (const [id, version] of Object.entries(body?.synced && typeof body.synced === 'object' ? body.synced : {})) {
    if (Number.isInteger(Number(id)) && Number.isInteger(Number(version))) synced[Number(id)] = Number(version);
  }
  const ok = body?.ok !== false;
  return {
    at: now.toISOString(),
    host: typeof body?.host === 'string' ? body.host.slice(0, 255) : null,
    ok,
    error: ok ? null : String(body?.error || 'The sync failed').slice(0, 1000),
    summary: typeof body?.summary === 'string' ? body.summary.slice(0, 1000) : null,
    sent: count(body?.sent),
    received: count(body?.received),
    conflicts: (Array.isArray(body?.conflicts) ? body.conflicts : []).map(String).slice(0, 20),
    // Files the Mac left out of the sync (a name pm will not take, a file it cannot read), each with why.
    skipped: (Array.isArray(body?.skipped) ? body.skipped : []).slice(0, 20).map((item) => ({ path: String(item?.path ?? '').slice(0, 400), reason: String(item?.reason ?? '').slice(0, 300) })).filter((item) => item.path),
    // A failed sync says nothing new about what is on the Mac.
    ...(ok && { synced })
  };
}

const plainLine = (line) => line.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^\s*>\s?/, '')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim();

/**
 * One line of what a note says, for a list: the words around the first match of `q` when it was searched for, else the start of the
 * text after its title heading (Markdown marks taken out).
 */
export function noteSnippet(content, q = null, length = 160) {
  const body = String(content ?? '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  const lines = body.split(/\r?\n/).map(plainLine).filter(Boolean);
  const needle = String(q ?? '').trim().toLowerCase();
  if (needle) {
    const hit = lines.find((line) => line.toLowerCase().includes(needle));
    if (hit) {
      const at = hit.toLowerCase().indexOf(needle);
      const start = Math.max(0, at - 50);
      return `${start > 0 ? '…' : ''}${hit.slice(start, start + length)}${hit.length > start + length ? '…' : ''}`;
    }
  }
  const first = /^\s{0,3}#{1,6}\s/.test(body.trimStart()) ? 1 : 0;
  const text = lines[first] || '';
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

/** A note as the API shows it, with its ties. `content` only when asked for (lists leave it out). `snippet`: a line of its text (`true`, or the words searched for). */
export function presentNote(note, { clients = [], projects = [], tasks = [], content = true, synced = null, followUps = null, snippet = false } = {}) {
  const client = note.client_id ? clients.find((item) => item.id === Number(note.client_id)) : null;
  const project = note.project_id ? projects.find((item) => item.id === Number(note.project_id)) : null;
  const task = note.task_id ? tasks.find((item) => item.id === Number(note.task_id)) : null;
  return {
    id: note.id,
    path: note.path,
    title: noteTitle(note.content || '', note.path),
    ...(content && { content: note.content }),
    ...(snippet !== false && { snippet: noteSnippet(note.content, snippet === true ? null : snippet) }),
    hash: note.hash || contentHash(note.content || ''),
    version: note.version,
    deleted: Boolean(note.deleted),
    mac_sync: macSync(note, synced),
    conflict_copy: isConflictCopy(note.path),
    // Ticked and all boxes of its checklists (`{ done, total }`), or null without any. A list reads them from the database (`check_open`, `check_done`).
    checks: note.check_open != null
      ? (Number(note.check_open) + Number(note.check_done) ? { done: Math.round(Number(note.check_done)), total: Math.round(Number(note.check_open) + Number(note.check_done)) } : null)
      : checkCounts(note.content),
    tie: task ? 'task' : project ? 'project' : client ? 'client' : 'none',
    client: client ? { id: client.id, slug: client.slug, name: client.name, abbreviation: client.abbreviation ?? null, color: client.color ?? null } : null,
    project: project ? { id: project.id, name: project.name } : null,
    task: task ? { id: task.id, title: task.title, external_id: task.external_id, source: task.source } : null,
    // A meeting note's follow-through: `pending` until its action items have been gone through (`done`) or skipped. Null for every other note.
    follow_up: followUps?.get(Number(note.id))?.status ?? null,
    created_at: note.created_at,
    updated_at: note.updated_at
  };
}

/**
 * What sits beside a note: its client's projects that are not finished, each with its open tasks (the tasks no project has
 * go in `tasks`). A note tied to a project (or to a task in one) is limited to that project. A note with no client has none.
 * `projects` are the client's, `tasks` its open ones.
 */
export function noteOutline(note, { client = null, projects = [], tasks = [] } = {}) {
  if (!client) return { client: null, project: null, projects: [], tasks: [] };
  const limit = note.project_id ? Number(note.project_id) : null;
  const shown = (task) => ({ id: task.id, title: task.title, external_id: task.external_id, source: task.source, status: task.status, due_date: task.due_date ?? null, url: task.url ?? null, project_id: task.project_id ?? null });
  const mine = (project) => tasks.filter((task) => Number(task.project_id) === project.id).map(shown);
  const chosen = projects.filter((project) => (limit ? project.id === limit : project.status !== 'done'));
  const limited = limit ? chosen[0] : null;
  return {
    client: { id: client.id, slug: client.slug, name: client.name, abbreviation: client.abbreviation ?? null, color: client.color ?? null },
    project: limited ? { id: limited.id, name: limited.name } : null,
    projects: chosen.map((project) => ({ id: project.id, name: project.name, status: project.status, tasks: mine(project) })),
    tasks: limit ? [] : tasks.filter((task) => !task.project_id).map(shown)
  };
}

/**
 * The names for a note's `**Attendees:**` line, from what a calendar event or a form gives: text, or `{ name, email }` (the name, else
 * the address). One line, no commas inside a name (they separate the people), each person once, at most 30.
 */
export function attendeeNames(list) {
  const names = [];
  for (const item of Array.isArray(list) ? list : []) {
    const raw = typeof item === 'string' ? item : item?.name || item?.email || '';
    const name = String(raw).replace(/[\r\n*,;]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (name && !names.some((seen) => seen.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  return names.slice(0, 30);
}

/** The Meeting workflow's note: a title, who it is for, who was there, and room for an agenda, the notes and what comes out of it. */
export function meetingNote({ title = null, date, client, project = null, attendees = [] }) {
  const heading = title || `Meeting ${date}`;
  return {
    title: heading,
    content: `# ${heading}\n\n**Client:** ${client.name}\n${project ? `**Project:** ${project.name}\n` : ''}**Date:** ${date}\n**Attendees:** ${attendeeNames(attendees).join(', ')}\n\n## Agenda\n\n- \n\n## Notes\n\n\n\n## Action items\n\n- [ ] \n`
  };
}

// ------------------------------------------------------------------------------------------------- tasks from a note

/** How much text AI may be sent to find tasks in: a long meeting note fits, so the whole note works without highlighting. */
export const noteTasksLimit = 100000;
const noteTasksMost = 30;

export const noteTasksSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks'],
  properties: {
    tasks: {
      type: 'array',
      maxItems: noteTasksMost,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          title: { type: 'string', description: 'A short, imperative task title, under 120 characters.' },
          body: { type: 'string', description: 'Markdown: the detail from the note the task needs. Empty when the title says it all.' },
          from_action_items: { type: 'boolean', description: 'True when the passage lists this task under an Action items style section (Action items, Next steps, To-do, Follow-ups), even if it is also mentioned elsewhere.' }
        }
      }
    }
  }
};

export const noteTasksSystem = `You turn a passage from someone's working notes into tasks for their task tracker.
Read the whole passage and find every distinct piece of work it asks for, wherever it appears: a task list, a checkbox, a line in
a discussion ("I'll send the quote"), a decision that needs doing. One task per piece of work; one is fine when there is one.
The same work is often said more than once (discussed in the notes, then listed under Action items). Return it once, never twice.
Sections called Action items, Next steps, To-do or Follow-ups are the note-taker's own list of what to do: treat their items as the
authority. When something there is also mentioned elsewhere, make one task from the section's item, keep its wording, and add any
extra detail from the other mention to its body. Set from_action_items to true for every task that is listed in such a section, and
list those tasks first, in the section's order, then the rest in the order the passage mentions them.
Titles are short and imperative ("Send the revised quote to Dana"). A body holds only detail from the passage that the
task needs (names, links, numbers, acceptance points), as Markdown; leave it empty otherwise, and never restate the
note's title, project or client in it (the task already lives there). Never invent work the
passage does not ask for, and never add dates or people it does not name. Skip work that is already done (a ticked
"- [x]" item, or one the text says is finished) and background that is only information. When the passage asks for nothing, return no tasks.`;

// Text someone selected in another app and chose to split into tasks. Unlike a note, it need not ask for anything: choosing to split it is the
// request, so a list's items (or a text's separate points) are the tasks even when they read as ideas, bugs or topics rather than to-dos.
const textTasksSystem = `Someone selected this text in another app and asked for it to be split into separate tasks for their task tracker.
They chose to split it, so do not ask whether it "needs" tasks: make them. When the text is a list (bullets, numbers, checkboxes, or one item per
line), make one task per item, in order, keeping its wording. When it is paragraphs or prose, make one task per distinct thing it says needs
attention, doing or deciding (a request, a bug, a question to answer, an idea to try), in the order it appears. An item that is only a heading
or a label for the list below it is not a task.
Titles are short and imperative ("Fix the footer on phones"); rewrite a title only to make it read as something to do. A body holds only extra detail
from the text that the task needs (names, links, numbers, sub-points of that item), as Markdown; leave it empty otherwise. Never invent work the text
does not contain, never add dates or people it does not name, and return each piece of work once. Skip an item that is ticked ("- [x]") or that the text
says is finished. Return no tasks only when the text is empty of anything that could be a task.`;

// A heading that opens a list of what to do. Its items win over the same work mentioned elsewhere in the note.
const actionHeading = /^ {0,3}#{1,6}[ \t]+(?:\*\*)?(?:action[ -]?items?|actions?|next[ -]steps?|to-?do'?s?|follow[ -]?ups?|tasks)(?:\*\*)?[ \t]*:?[ \t]*(?:\*\*)?[ \t]*$/gim;

/** The headings in a passage that are lists of what to do ("Action items", "Next steps"…), as written. */
export function actionSections(text) {
  return [...String(text ?? '').matchAll(actionHeading)].map((match) => match[0].replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(/\*\*/g, '').trim());
}

/**
 * The request the agent hands to AI: the passage (the whole note when nothing was highlighted), with the note's title and project for context.
 * Text that is not in a note (selected in another app) has no `note`.
 */
export function noteTasksRequest({ selection, note = null, project = null, model = null, whole = false }) {
  const sections = actionSections(selection);
  const lines = [
    note ? `Note: ${note.title}` : null,
    project ? `Project: ${project.name}${project.client_name ? ` (client ${project.client_name})` : ''}` : null,
    sections.length ? `Action item sections in the passage: ${sections.map((heading) => `"${heading}"`).join(', ')}` : null,
    '',
    whole ? 'Passage (the whole note):' : 'Passage:',
    '"""',
    selection,
    '"""'
  ].filter((line) => line !== null);
  return { system: note ? noteTasksSystem : textTasksSystem, prompt: lines.join('\n'), schema: noteTasksSchema, model };
}

// What makes two titles the same work: the words, ignoring case, punctuation and a few filler words.
export const sameWork = (title) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\b(?:the|a|an|to|please)\b/g, ' ').replace(/\s+/g, ' ').trim();

const dayOrNull = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`)) ? String(value) : null);

const mergedBody = (first, second) => {
  if (!second || first.includes(second)) return first;
  if (!first || second.includes(first)) return second;
  return `${first}\n\n${second}`;
};

/**
 * The tasks in an AI answer, cleaned up: titles trimmed and capped, empty ones dropped, the same work listed once (the one from an
 * Action items section wins, and keeps any detail the other had), and the ones from Action items first. The rest keep their order.
 */
export function readNoteTasks(output) {
  const list = Array.isArray(output?.tasks) ? output.tasks : [];
  const kept = new Map();
  for (const item of list) {
    const title = String(item?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!title) continue;
    const task = { title, body: String(item?.body ?? '').trim(), action: item?.from_action_items === true, due_date: dayOrNull(item?.due_date), waiting_on: String(item?.waiting_on ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) };
    const key = sameWork(title) || title.toLowerCase();
    const earlier = kept.get(key);
    if (!earlier) { kept.set(key, task); continue; }
    const [winner, other] = task.action && !earlier.action ? [task, earlier] : [earlier, task];
    kept.set(key, { ...winner, body: mergedBody(winner.body, other.body), due_date: winner.due_date ?? other.due_date, waiting_on: winner.waiting_on || other.waiting_on });
  }
  const tasks = [...kept.values()];
  // `due_date` and `waiting_on` are hints, only there when the note says them (a meeting's follow-through asks for them): the person confirms or clears each.
  return [...tasks.filter((task) => task.action), ...tasks.filter((task) => !task.action)].slice(0, noteTasksMost)
    .map(({ title, body, due_date: dueDate, waiting_on: waitingOn }) => ({ title, body, ...(dueDate && { due_date: dueDate }), ...(waitingOn && { waiting_on: waitingOn }) }));
}

// ------------------------------------------------------------------------------------------------- call transcripts

/** How long a transcript AI may be sent (about three hours of talk). */
export const transcriptLimit = 300000;

export const callSummarySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'decisions', 'action_items'],
  properties: {
    summary: { type: 'string', description: 'Two to five sentences: what the call was about and where it ended up.' },
    decisions: { type: 'array', maxItems: 20, items: { type: 'string' }, description: 'What was agreed, one short line each.' },
    action_items: { type: 'array', maxItems: 30, items: { type: 'string' }, description: 'Who will do what, one short line each, naming the person as the transcript labels them.' }
  }
};

const callSummarySystem = `You summarise the transcript of a call for the notes of the person who recorded it (labelled with their own name, or "You").
Speakers are labelled as the transcript labels them (You, Speaker 1, or a name); keep those labels and never guess other names.
Write plainly and briefly. Only include decisions that were actually agreed and action items someone actually took on; leave a
list empty rather than inventing. The transcript is machine-made, so ignore obvious mis-hearings rather than repeating them.`;

/** The request the agent hands to AI for a call note's Summary, Decisions and Action items. */
export function callSummaryRequest({ note, transcript, model = null }) {
  return {
    system: callSummarySystem,
    prompt: [`Note: ${note.title}`, '', 'Transcript:', '"""', transcript, '"""'].join('\n'),
    schema: callSummarySchema,
    model
  };
}

const lines = (list, limit) => (Array.isArray(list) ? list : []).map((item) => String(item ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, limit);

/** An AI summary, cleaned up. */
export function readCallSummary(output) {
  return {
    summary: String(output?.summary ?? '').trim(),
    decisions: lines(output?.decisions, 20),
    action_items: lines(output?.action_items, 30)
  };
}

export const speakerNamesSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['speakers'],
  properties: {
    speakers: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label', 'name', 'reason'],
        properties: {
          label: { type: 'string', description: 'The label as it appears in the transcript, such as "Speaker 2".' },
          name: { type: 'string', description: 'The name you think it is. Empty when the transcript gives no clue.' },
          reason: { type: 'string', description: 'The line that gives it away, briefly ("You say \\"thanks, Dana\\" right before they answer").' }
        }
      }
    }
  }
};

const speakerNamesSystem = `You read the transcript of a call where everyone but the person recording (labelled with their own name, or "You")
is labelled Speaker 1, Speaker 2 and so on, and suggest each speaker's name from how people address or introduce each other. Only suggest a name the transcript actually
supports, and say which line gives it away; leave the name empty when there is no clue. This is a suggestion for the user to confirm.`;

/** The request the agent hands to AI for guessing who Speaker 1, 2… are. */
export function speakerNamesRequest({ note, transcript, labels, model = null }) {
  return {
    system: speakerNamesSystem,
    prompt: [`Note: ${note.title}`, `Speakers to name: ${labels.join(', ')}`, '', 'Transcript:', '"""', transcript, '"""'].join('\n'),
    schema: speakerNamesSchema,
    model
  };
}

/** The suggested names, keeping only labels that were asked about. */
export function readSpeakerNames(output, labels) {
  const list = Array.isArray(output?.speakers) ? output.speakers : [];
  return list
    .map((item) => ({ label: String(item?.label ?? '').trim(), name: String(item?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), reason: String(item?.reason ?? '').trim().slice(0, 300) }))
    .filter((item) => labels.includes(item.label));
}

/** The "Speaker N" labels in a transcript, in order of first appearance. */
export function speakerLabels(transcript) {
  return [...new Set([...String(transcript).matchAll(/\*\*(Speaker \d+)\*\*/g)].map((match) => match[1]))];
}
