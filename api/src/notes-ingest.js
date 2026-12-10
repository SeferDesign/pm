// Notes for a pm that cannot read your notes folder itself (the cloud one): `pm agent` on your Mac sends the markdown files
// and they are written under NOTES_ROOT, where the rest of pm reads them exactly as it would a folder you mount. Each push is
// the whole folder: files that are no longer in it are removed.
import fs from 'node:fs/promises';
import path from 'node:path';
import { pmNotesFolder } from './sources/markdown.js';

export const limits = { files: 5000, fileBytes: 2 * 1024 * 1024, totalBytes: 24 * 1024 * 1024 };

/** The path a pushed file may have: relative, inside the folder, markdown, and not in a hidden or archive folder. */
export function cleanNotePath(value) {
  if (typeof value !== 'string' || !value || value.length > 500 || value.includes('\0')) return null;
  const parts = value.replace(/\\/g, '/').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) return null;
  if (parts.slice(0, -1).some((part) => part.toLowerCase() === 'archive')) return null;
  // pm's own notes reach it through /notes/pm, not the folder push.
  if (parts.length > 1 && parts[0].toLowerCase() === pmNotesFolder) return null;
  if (!parts.at(-1).toLowerCase().endsWith('.md')) return null;
  return parts.join('/');
}

async function walk(directory, root) {
  const found = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await walk(full, root));
    else found.push(path.relative(root, full));
  }
  return found;
}

/**
 * Makes the folder at `root` hold exactly `files` ([{ path, content, modified? }]). Returns { written, removed, skipped }.
 * A file that is unchanged is left alone, so its modification time (which the Notes tab shows) stays put.
 */
export async function replaceNotes(root, files) {
  const wanted = new Map();
  let skipped = 0;
  let total = 0;
  for (const file of files) {
    const clean = cleanNotePath(file?.path);
    if (!clean || typeof file.content !== 'string') { skipped += 1; continue; }
    const bytes = Buffer.byteLength(file.content);
    total += bytes;
    if (bytes > limits.fileBytes || total > limits.totalBytes || wanted.size >= limits.files) { skipped += 1; continue; }
    wanted.set(clean, file);
  }
  await fs.mkdir(root, { recursive: true });
  let written = 0;
  for (const [relative, file] of wanted) {
    const full = path.join(root, relative);
    const same = await fs.readFile(full, 'utf8').then((text) => text === file.content).catch(() => false);
    if (same) continue;
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, file.content);
    const modified = Date.parse(file.modified);
    if (Number.isFinite(modified)) await fs.utimes(full, new Date(), new Date(modified));
    written += 1;
  }
  let removed = 0;
  for (const existing of await walk(root, root)) {
    if (wanted.has(existing.split(path.sep).join('/')) || !existing.toLowerCase().endsWith('.md')) continue;
    await fs.rm(path.join(root, existing));
    removed += 1;
  }
  // Folders left empty by that.
  const prune = async (directory) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const full = path.join(directory, entry.name);
      await prune(full);
      if (!(await fs.readdir(full)).length) await fs.rmdir(full);
    }
  };
  await prune(root);
  return { written, removed, skipped, files: wanted.size };
}
