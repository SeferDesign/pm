// Notes you write in pm (web, Mac, iPhone and iPad). pm keeps them in its database and `pm agent` keeps a folder on your Mac
// in step with them, both ways: `<notes folder>/pm notes/`. A note's path in that folder is its identity:
//
//   pm notes/Acme Co/Site rebuild/Kickoff.md   a note on Acme Co's "Site rebuild" project
//   pm notes/Acme Co/Ideas.md                  a note on the client Acme Co
//   pm notes/Scratch.md                        a note on nothing in particular
//
// The first folder is matched to a client and the second to one of its projects (by name or slug), so a note made in
// Obsidian lands on the right page too. Each save bumps a note's version; a save that names an older version is refused
// (409), which is how two editors (or the agent and you) never overwrite each other's changes unseen.
import { createHash } from 'node:crypto';
import { noteTitle, slugify } from './sources/markdown.js';

export { pmNotesFolder } from './sources/markdown.js';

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
  return String(name || '').replace(/[/\\\0:*?"<>|]+/g, '-').replace(/^[.\s]+|\s+$/g, '').replace(/\s+/g, ' ').slice(0, 80);
}

/** Where a new note goes: under its client's and project's folders, named from its title. */
export function newNotePath(title, { client = null, project = null } = {}) {
  const name = fileSafe(title) || 'Untitled';
  return [client && fileSafe(client.name), client && project && fileSafe(project.name), `${name}.md`].filter(Boolean).join('/');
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

/** The client and project a note's folders name, if any. */
export function placeNote(notePath, clients, projects) {
  const folders = notePath.split('/').slice(0, -1);
  const client = folders[0] ? clients.find((item) => matches(folders[0], item)) || null : null;
  const project = client && folders[1] ? projects.find((item) => item.client_id === client.id && matches(folders[1], item)) || null : null;
  return { client, project };
}

/** A note as the API shows it. `content` only when asked for (lists leave it out). */
export function presentNote(note, { clients = [], projects = [], content = true } = {}) {
  const { client, project } = placeNote(note.path, clients, projects);
  return {
    id: note.id,
    path: note.path,
    title: noteTitle(note.content || '', note.path),
    ...(content && { content: note.content }),
    hash: note.hash || contentHash(note.content || ''),
    version: note.version,
    deleted: Boolean(note.deleted),
    client: client ? { id: client.id, slug: client.slug, name: client.name, color: client.color ?? null } : null,
    project: project ? { id: project.id, name: project.name } : null,
    created_at: note.created_at,
    updated_at: note.updated_at
  };
}

// ------------------------------------------------------------------------------------------------- tasks from a note

export const noteTasksSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['tasks'],
  properties: {
    tasks: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title'],
        properties: {
          title: { type: 'string', description: 'A short, imperative task title, under 120 characters.' },
          body: { type: 'string', description: 'Markdown: the detail from the note the task needs. Empty when the title says it all.' }
        }
      }
    }
  }
};

const noteTasksSystem = `You turn a passage from someone's working notes into tasks for their task tracker.
Make one task per distinct piece of work the passage asks for, in the order it mentions them; one is fine when there is one.
Titles are short and imperative ("Send the revised quote to Dana"). A body holds only detail from the passage that the
task needs (names, links, numbers, acceptance points), as Markdown; leave it empty otherwise, and never restate the
note's title, project or client in it (the task already lives there). Never invent work the
passage does not ask for, and never add dates or people it does not name. When the passage asks for nothing, return no tasks.`;

/** The request the agent hands to AI: the passage, with the note's title and project for context. */
export function noteTasksRequest({ selection, note, project = null, model = null }) {
  const lines = [
    `Note: ${note.title}`,
    project ? `Project: ${project.name}${project.client_name ? ` (client ${project.client_name})` : ''}` : null,
    '',
    'Passage:',
    '"""',
    selection,
    '"""'
  ].filter((line) => line !== null);
  return { system: noteTasksSystem, prompt: lines.join('\n'), schema: noteTasksSchema, model };
}

/** The tasks in an AI answer, cleaned up: titles trimmed and capped, empty ones dropped. */
export function readNoteTasks(output) {
  const list = Array.isArray(output?.tasks) ? output.tasks : [];
  return list.map((item) => ({
    title: String(item?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
    body: String(item?.body ?? '').trim()
  })).filter((item) => item.title).slice(0, 20);
}
