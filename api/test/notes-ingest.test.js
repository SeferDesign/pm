import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import inject from 'light-my-request';
import { cleanNotePath, replaceNotes } from '../src/notes-ingest.js';
import { createApp } from '../src/app.js';
import { markdownFiles } from '../src/sources/markdown.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('only markdown inside the folder is accepted: no escapes, hidden or archive folders', () => {
  assert.equal(cleanNotePath('Acme/Site/notes.md'), 'Acme/Site/notes.md');
  assert.equal(cleanNotePath('Acme.MD'), 'Acme.MD');
  for (const bad of ['../x.md', '/etc/x.md', 'a/../b.md', '.hidden/x.md', 'a/.x.md', 'Acme/archive/old.md', 'notes.txt', '', 'a//b.md', 42]) assert.equal(cleanNotePath(bad), null, String(bad));
});

test('a push makes the folder hold exactly the files sent, leaving unchanged ones alone', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-notes-'));
  const first = await replaceNotes(root, [
    { path: 'Acme/index.md', content: '# Acme', modified: '2026-01-02T03:04:05Z' },
    { path: 'Acme/old.md', content: 'old' },
    { path: 'Blue.md', content: '# Blue' },
    { path: 'Acme/archive/x.md', content: 'skipped' },
    { path: '../escape.md', content: 'skipped' }
  ]);
  assert.deepEqual([first.written, first.removed, first.skipped], [3, 0, 2]);
  assert.deepEqual(await markdownFiles(root, root), ['Acme/index.md', 'Acme/old.md', 'Blue.md']);
  assert.equal((await fs.stat(path.join(root, 'Acme/index.md'))).mtime.toISOString(), '2026-01-02T03:04:05.000Z');

  const second = await replaceNotes(root, [{ path: 'Acme/index.md', content: '# Acme' }, { path: 'Blue.md', content: '# Blue 2' }]);
  assert.deepEqual([second.written, second.removed], [1, 1]);
  assert.deepEqual(await markdownFiles(root, root), ['Acme/index.md', 'Blue.md']);
  assert.equal((await fs.stat(path.join(root, 'Acme/index.md'))).mtime.toISOString(), '2026-01-02T03:04:05.000Z'); // untouched
  await replaceNotes(root, []);
  assert.deepEqual(await fs.readdir(root), []);
  await fs.rm(root, { recursive: true });
});

test('the API takes a notes push only when notes come from the agent, and links the clients afterwards', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-notes-'));
  const store = new MemoryStore();
  const synced = [];
  const base = { store, apiAccessToken: 't', sync: async (options) => { synced.push(options.sources); return {}; } };
  const auth = { authorization: 'Bearer t' };
  const direct = createApp({ ...base, settings: { notesRoot: root, notesFromAgent: false } });
  assert.equal((await inject(direct, { method: 'PUT', url: '/v1/notes/snapshot', headers: auth, payload: { files: [] } })).statusCode, 409);

  const app = createApp({ ...base, settings: { notesRoot: root, notesFromAgent: true } });
  const pushed = await inject(app, { method: 'PUT', url: '/v1/notes/snapshot', headers: auth, payload: { root: '/Users/me/Notes/Clients', files: [{ path: 'Acme/index.md', content: '# Acme' }] } });
  assert.equal(pushed.statusCode, 200, pushed.body);
  assert.deepEqual([pushed.json().written, pushed.json().files], [1, 1]);
  assert.deepEqual(synced, [['markdown']]);
  assert.deepEqual(await markdownFiles(root, root), ['Acme/index.md']);
  // Links that open a file use the folder on the Mac, not the one on the server.
  const session = (await inject(app, { url: '/v1/session', headers: auth })).json();
  assert.deepEqual([session.notes_root, session.notes_from_agent, session.sources.markdown], ['/Users/me/Notes/Clients', true, true]);
  assert.equal((await inject(app, { method: 'PUT', url: '/v1/notes/snapshot', headers: auth, payload: {} })).statusCode, 400);
  await fs.rm(root, { recursive: true });
});
