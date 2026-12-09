import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { findUnlinked, listNotesFiles } from '../src/sources/markdown.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

async function vault(files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-vault-'));
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  return root;
}
const sync = (store, root, now = new Date('2026-12-09T10:00:00Z')) => runSync(store, { sources: ['markdown'], settings: { notesRoot: root }, now });

test('syncing notes links folders to clients and never makes a task or a project', async () => {
  const root = await vault({
    'acme-co/site.md': '---\nproject: Site\n---\n# Site Rebuild\n- [ ] One\n- [/] Two\n',
    'acme-co/README.md': '- [ ] General thing\n',
    'Globex.md': '# Globex\n- [ ] A\n'
  });
  const store = new MemoryStore();
  await store.createClient({ slug: 'globex', name: 'Globex' });
  const result = await sync(store, root);
  assert.deepEqual(result.markdown, { ok: true, count: 0, message: '1 client folders' });
  assert.deepEqual(store.clients.map((client) => [client.slug, client.notes_folder]), [['globex', 'Globex.md'], ['acme-co', 'acme-co']]);
  assert.deepEqual([store.tasks.length, store.projects.length], [0, 0]);
});

test('tasks an earlier version read from notes are cleared; other sources are untouched', async () => {
  const root = await vault({ 'Acme/a.md': '- [ ] One\n' });
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme', notes_folder: 'Acme' });
  const base = { client_id: client.id, project_id: null, seen_at: 'a' };
  await store.upsertTask({ ...base, source: 'markdown', scope: 'markdown', external_id: 'Acme/a.md#1', title: 'Old note task', state: 'open', status: 'open' });
  await store.upsertTask({ ...base, source: 'github', scope: 'github:acme/app', external_id: 'acme/app#1', title: 'Issue', state: 'open', status: 'open' });
  await sync(store, root);
  assert.deepEqual(store.tasks.map((task) => task.title), ['Issue']);
});

test('a document at the top joins the client of the same name; others are listed as not linked yet', async () => {
  const root = await vault({ 'Globex.md': 'A\n', 'Lauren Egidi.md': 'B\n', 'Archive/Old.md': 'D\n', '_notes.md': 'E\n' });
  const store = new MemoryStore();
  await store.createClient({ slug: 'globex', name: 'Globex' });
  const result = await sync(store, root);
  assert.equal(store.clients[0].notes_folder, 'Globex.md');
  assert.equal(result.markdown.message, '0 client folders, 1 not linked to a client');
  const unlinked = await findUnlinked(root, new Set(['Globex.md']));
  assert.deepEqual(unlinked.map((item) => [item.name, item.kind]), [['Lauren Egidi', 'file']]);
});

test('a notes path that is missing is reported', async () => {
  const root = await vault({ 'Acme.md': 'Notes\n' });
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme', notes_folder: 'Acme.md' });
  await sync(store, root);
  await fs.rename(path.join(root, 'Acme.md'), path.join(root, 'moved.md'));
  const result = await sync(store, root, new Date('2026-12-09T10:05:00Z'));
  assert.deepEqual([result.markdown.ok, result.markdown.message], [false, 'Notes not found: Acme.md']);
});

test('the notes tab lists a path\'s files, newest first', async () => {
  const root = await vault({ 'Acme/a.md': '# Alpha\n- [ ] One\n', 'Acme/b.md': 'No heading\n' });
  await fs.utimes(path.join(root, 'Acme/a.md'), new Date('2026-01-01'), new Date('2026-01-01'));
  const files = await listNotesFiles(root, 'Acme');
  assert.deepEqual(files.map((file) => [file.file, file.title]), [['Acme/b.md', 'B'], ['Acme/a.md', 'Alpha']]);
  assert.deepEqual((await listNotesFiles(root, 'Acme/a.md')).map((file) => file.file), ['Acme/a.md']);
  assert.deepEqual(await listNotesFiles(root, 'Nope'), []);
});

test('a project shows its own notes, else its client\'s; no task can be added to a note', async () => {
  const root = await vault({ 'Acme.md': '# Site\n- [ ] One\n' });
  const store = new MemoryStore();
  const settings = { notesRoot: root };
  const client = await store.createClient({ slug: 'acme', name: 'Acme', notes_folder: 'Acme.md' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  const app = createApp({ store, apiAccessToken: 't', settings, sync: (options) => runSync(store, { settings, ...options }) });
  const auth = { authorization: 'Bearer t' };

  const notes = (await inject(app, { url: '/v1/projects/app/notes', headers: auth })).json();
  assert.deepEqual([notes.path, notes.kind, notes.fallback, notes.files.map((file) => file.file)], ['Acme.md', 'file', true, ['Acme.md']]);
  assert.equal((await inject(app, { url: '/v1/clients/acme/notes', headers: auth })).json().fallback, false);

  for (const url of ['/v1/projects/app/tasks', '/v1/clients/acme/tasks']) {
    assert.equal((await inject(app, { method: 'POST', url, headers: auth, payload: { title: 'Nope' } })).statusCode, 404);
  }
  assert.equal(await fs.readFile(path.join(root, 'Acme.md'), 'utf8'), '# Site\n- [ ] One\n');

  await fs.writeFile(path.join(root, 'Someone Else.md'), 'Hello\n');
  const unlinked = (await inject(app, { url: '/v1/notes/unlinked', headers: auth })).json();
  assert.deepEqual(unlinked.map((item) => item.path), ['Someone Else.md']);
  const outside = await inject(app, { method: 'PATCH', url: '/v1/clients/acme', headers: auth, payload: { notes_folder: '../secrets' } });
  assert.equal(outside.statusCode, 400);
});

test('search finds projects, clients and note files by name, but not tasks from notes', async () => {
  const root = await vault({ 'Acme/Site Plan.md': '- [ ] Move DNS\n', 'Acme/Other.md': 'Else\n' });
  const store = new MemoryStore();
  const settings = { notesRoot: root };
  const app = createApp({ store, apiAccessToken: 't', settings, sync: (options) => runSync(store, { settings, ...options }) });
  await runSync(store, { sources: ['markdown'], settings });
  const auth = { authorization: 'Bearer t' };
  const result = (await inject(app, { url: '/v1/search?q=site', headers: auth })).json();
  assert.deepEqual([result.projects.length, result.notes.map((item) => item.file), result.clients.length], [0, ['Acme/Site Plan.md'], 0]);
  assert.deepEqual((await inject(app, { url: '/v1/search?q=dns', headers: auth })).json().tasks, []);
  assert.deepEqual((await inject(app, { url: '/v1/search?q=a', headers: auth })).json(), { tasks: [], projects: [], clients: [], notes: [] });
});
