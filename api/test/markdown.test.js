import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { clientFolders, listNotesFiles, noteTitle, notesPath, parseFrontMatter, slugify } from '../src/sources/markdown.js';

test('a note\'s title is its front matter title, its first heading, or its file name', () => {
  assert.equal(noteTitle('---\ntitle: Kickoff call\n---\n# Heading\n', 'acme/a.md'), 'Kickoff call');
  assert.equal(noteTitle('Some intro\n\n## Site plan ##\nText\n', 'acme/a.md'), 'Site plan');
  assert.equal(noteTitle('Just text\n', 'acme/site-rebuild.md'), 'Site Rebuild');
  assert.deepEqual(parseFrontMatter('---\nproject: "Site"\n---\nBody').data, { project: 'Site' });
});

test('checkbox lines are plain text: notes make no tasks', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-notes-'));
  await fs.mkdir(path.join(root, 'acme'));
  await fs.writeFile(path.join(root, 'acme', 'site.md'), '# Site\n- [ ] Move DNS\n- [x] Pick a host\n');
  const markdown = await import('../src/sources/markdown.js');
  for (const removed of ['parseTasks', 'addTask', 'setTaskStatus', 'scanNotes', 'projectAddTarget', 'clientAddTarget']) {
    assert.equal(markdown[removed], undefined, `${removed} is gone`);
  }
  assert.deepEqual((await listNotesFiles(root, 'acme')).map((file) => [file.file, file.title, Object.keys(file).includes('open_tasks')]), [['acme/site.md', 'Site', false]]);
});

test('client folders skip hidden, underscore and archive folders', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-notes-'));
  for (const folder of ['acme', '.hidden', '_templates', 'Archive']) await fs.mkdir(path.join(root, folder));
  await fs.writeFile(path.join(root, 'loose.md'), 'x');
  assert.deepEqual(await clientFolders(root), ['acme']);
});

test('paths cannot leave the notes folder', () => {
  assert.throws(() => notesPath('/notes', '../etc/passwd'), /outside the notes folder/);
  assert.equal(notesPath('/notes', 'acme/site.md'), '/notes/acme/site.md');
  assert.equal(slugify('  Café Déjà Vu! '), 'cafe-deja-vu');
});
