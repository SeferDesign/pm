// Markdown notes: one folder per client under the notes root, for reading. pm never turns a note into tasks and never
// writes to one: it lists the files, links them to clients and projects, and opens them in your notes app.
//
//   <root>/<client folder>/...   a client's notes (any depth; `archive` and hidden folders are skipped)
//   <root>/<client>.md           a client's single document
//
// A file's title is its front matter `title:`, else its first `# Heading`, else its file name.
import fs from 'node:fs/promises';
import path from 'node:path';

/** The folder of notes written in pm (pm-notes.js). They are pm's own, so the read-only notes code leaves it alone. */
export const pmNotesFolder = 'pm notes';
const isPmNotes = (name) => name.toLowerCase() === pmNotesFolder;

const frontMatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const headingPattern = /^#{1,6}\s+(.+?)\s*#*\s*$/m;

export function slugify(value) {
  return String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}

export function titleize(slug) {
  return String(slug).replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()).trim();
}

export function parseFrontMatter(text) {
  const match = text.match(frontMatterPattern);
  if (!match) return { data: {}, body: text };
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const pair = line.match(/^([A-Za-z_][\w-]*):\s*(.*?)\s*$/);
    if (pair) data[pair[1].toLowerCase()] = pair[2].replace(/^["']|["']$/g, '');
  }
  return { data, body: text.slice(match[0].length) };
}

/** A note's title: front matter `title:`, else its first heading, else its file name. */
export function noteTitle(text, file) {
  const { data, body } = parseFrontMatter(text);
  return data.title || body.match(headingPattern)?.[1].trim() || titleize(path.basename(file, path.extname(file)));
}

/** Every markdown file under a directory, as paths relative to `root`. Hidden and `archive` folders are skipped. */
export async function markdownFiles(directory, root) {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.toLowerCase() === 'archive') continue;
      if (isPmNotes(entry.name) && path.resolve(directory) === path.resolve(root)) continue;
      files.push(...await markdownFiles(full, root));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push(path.relative(root, full));
    }
  }
  return files.sort();
}

/** The client folders at the top of the notes root (not hidden, `_` or Archive ones). */
export async function clientFolders(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('_') && entry.name.toLowerCase() !== 'archive' && !isPmNotes(entry.name))
    .map((entry) => entry.name);
}

/** Resolves a path relative to the notes root and refuses anything that would leave it. */
export function notesPath(root, file) {
  const full = path.resolve(root, file);
  if (full !== path.resolve(root) && !full.startsWith(path.resolve(root) + path.sep)) {
    throw new Error('That file is outside the notes folder');
  }
  return full;
}

/** What a notes path is: "file" (a document), "dir" (a folder), or null when it isn't there. */
export async function notesKind(root, relative) {
  const stat = await fs.stat(notesPath(root, relative)).catch(() => null);
  return stat ? (stat.isDirectory() ? 'dir' : 'file') : null;
}

/** The markdown files a notes path stands for: the document itself, or every document in the folder. */
export async function filesUnder(root, relative) {
  const kind = await notesKind(root, relative);
  if (kind === 'file') return [relative];
  if (kind === 'dir') return markdownFiles(notesPath(root, relative), path.resolve(root));
  return [];
}

/** One notes file's title and when it last changed. */
async function describeFile(root, file) {
  const full = notesPath(root, file);
  const [text, stat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)]);
  return { file, title: noteTitle(text, file), modified: stat.mtime.toISOString(), size: stat.size };
}

/** The files of a notes path for the Notes tab: title and when it changed. Newest first. */
export async function listNotesFiles(root, relative) {
  const files = [];
  for (const file of await filesUnder(root, relative)) {
    const note = await describeFile(root, file).catch(() => null);
    if (note) files.push(note);
  }
  return files.sort((left, right) => right.modified.localeCompare(left.modified));
}

/**
 * Notes at the top of the notes folder that no client claims yet: documents and folders (other than hidden, `_` and
 * Archive ones). `claimed` is the set of paths clients and projects already use.
 */
export async function findUnlinked(root, claimed) {
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  const found = [];
  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('.') || name.startsWith('_') || name.toLowerCase() === 'archive' || isPmNotes(name)) continue;
    const isDoc = entry.isFile() && name.toLowerCase().endsWith('.md');
    if (!isDoc && !entry.isDirectory()) continue;
    if (claimed.has(name)) continue;
    const files = isDoc ? [name] : await markdownFiles(path.join(root, name), path.resolve(root));
    let modified = null;
    for (const file of files) {
      const note = await describeFile(root, file).catch(() => null);
      if (note && (!modified || note.modified > modified)) modified = note.modified;
    }
    if (isDoc || files.length) found.push({ path: name, kind: isDoc ? 'file' : 'dir', name: titleize(isDoc ? name.replace(/\.md$/i, '') : name), modified });
  }
  return found.sort((left, right) => left.name.localeCompare(right.name));
}
