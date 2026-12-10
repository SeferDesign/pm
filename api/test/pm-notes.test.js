import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { cleanNotePath } from '../src/notes-ingest.js';
import { cleanPmNotePath, freePath, newNotePath, noteTasksRequest, placeNote, readNoteTasks } from '../src/pm-notes.js';
import { clientFolders, findUnlinked, markdownFiles } from '../src/sources/markdown.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme-co', name: 'Acme Co', color: '#ff0000' });
  const project = await store.createProject({ client_id: client.id, slug: 'site-rebuild', name: 'Site rebuild' });
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {} });
  const call = (method, url, payload) => inject(app, { method, url, headers: auth, ...(payload !== undefined && { payload }) });
  return { store, client, project, call };
}

test('note paths stay inside the folder and new notes are named from their title', () => {
  assert.equal(cleanPmNotePath('Acme Co/Site rebuild/Kickoff.md'), 'Acme Co/Site rebuild/Kickoff.md');
  for (const bad of ['../x.md', 'a/../b.md', '.hidden/x.md', 'x.txt', '.md', 'a//b.md', 'a/b:c.md', 42, '']) assert.equal(cleanPmNotePath(bad), null, String(bad));
  assert.equal(newNotePath('Kick/off: notes', { client: { name: 'Acme Co' }, project: { name: 'Site rebuild' } }), 'Acme Co/Site rebuild/Kick-off- notes.md');
  assert.equal(newNotePath('', {}), 'Untitled.md');
  assert.equal(freePath('A/Idea.md', new Set(['a/idea.md', 'a/idea 2.md'])), 'A/Idea 3.md');
});

test('a note belongs to the client and project its folders name', () => {
  const clients = [{ id: 1, slug: 'acme-co', name: 'Acme Co' }];
  const projects = [{ id: 7, client_id: 1, slug: 'site-rebuild', name: 'Site rebuild' }];
  assert.deepEqual(Object.values(placeNote('acme co/Site Rebuild/x.md', clients, projects)).map((item) => item?.id), [1, 7]);
  assert.deepEqual(Object.values(placeNote('Acme Co/x.md', clients, projects)).map((item) => item?.id), [1, undefined]);
  assert.deepEqual(Object.values(placeNote('x.md', clients, projects)), [null, null]);
});

test('notes are created, listed, saved with their version and deleted as tombstones', async () => {
  const { project, call } = await setup();
  const made = await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id });
  assert.equal(made.statusCode, 201, made.body);
  const note = made.json();
  assert.equal(note.path, 'Acme Co/Site rebuild/Kickoff.md');
  assert.deepEqual([note.title, note.version, note.client.slug, note.project.id], ['Kickoff', 1, 'acme-co', project.id]);
  // A second note with the same title gets its own file.
  assert.equal((await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id })).json().path, 'Acme Co/Site rebuild/Kickoff 2.md');

  const saved = await call('PUT', `/v1/notes/pm/${note.id}`, { content: '# Kickoff\n\n- call Dana', base_version: 1 });
  assert.equal(saved.json().version, 2);
  // An editor that still has version 1 is told, and given the current note.
  const stale = await call('PUT', `/v1/notes/pm/${note.id}`, { content: 'older', base_version: 1 });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().note.content, '# Kickoff\n\n- call Dana');

  const listed = (await call('GET', `/v1/notes/pm?project=${project.id}`)).json();
  assert.equal(listed.length, 2);
  assert.equal(listed[0].content, undefined);
  assert.equal((await call('POST', '/v1/notes/pm', { path: note.path, content: 'x' })).statusCode, 409);

  assert.equal((await call('DELETE', `/v1/notes/pm/${note.id}?base_version=1`)).statusCode, 409);
  assert.equal((await call('DELETE', `/v1/notes/pm/${note.id}?base_version=2`)).statusCode, 204);
  assert.equal((await call('GET', '/v1/notes/pm')).json().length, 1);
  const all = (await call('GET', '/v1/notes/pm?deleted=true&content=true')).json();
  assert.deepEqual(all.find((item) => item.id === note.id).deleted, true);
  // A file made again at that path (from the Mac) brings the note back.
  const back = await call('POST', '/v1/notes/pm', { path: note.path, content: '# Again' });
  assert.deepEqual([back.statusCode, back.json().id, back.json().version], [201, note.id, 4]);
});

test('highlighted text becomes a question for AI, answered through pm agent', async () => {
  const { store, project, call } = await setup();
  const note = (await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: 'Send Dana the quote' })).statusCode, 409); // no agent
  await store.setSetting('agent_seen_at', new Date().toISOString());
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: '  ' })).statusCode, 400);
  const asked = await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: 'Send Dana the quote' });
  assert.equal(asked.statusCode, 202, asked.body);

  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.equal(claim.launch.action, 'ai');
  assert.match(claim.ai.prompt, /Send Dana the quote/);
  assert.match(claim.ai.prompt, /Project: Site rebuild/);
  assert.ok(claim.ai.schema.properties.tasks);
  assert.equal((await call('GET', `/v1/notes/pm/suggestions/${asked.json().id}`)).json().status, 'running');

  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI proposed 1 task', output: { tasks: [{ title: ' Send Dana the quote ', body: '' }, { title: '' }] } });
  const answer = (await call('GET', `/v1/notes/pm/suggestions/${asked.json().id}`)).json();
  assert.deepEqual([answer.status, answer.tasks, answer.project.id], ['done', [{ title: 'Send Dana the quote', body: '' }], project.id]);
});

test('the AI request names the note and passage, and its answer is cleaned up', () => {
  const request = noteTasksRequest({ selection: 'Fix the footer', note: { title: 'Ideas' }, project: null });
  assert.equal(request.prompt, 'Note: Ideas\n\nPassage:\n"""\nFix the footer\n"""');
  assert.deepEqual(readNoteTasks({ tasks: [{ title: 'a\n b' }, { body: 'x' }] }), [{ title: 'a b', body: '' }]);
  assert.deepEqual(readNoteTasks(null), []);
});

test('the read-only notes code and the folder push leave the pm notes folder alone', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-notes-'));
  await fs.mkdir(path.join(root, 'pm notes/Acme'), { recursive: true });
  await fs.mkdir(path.join(root, 'Acme'));
  await fs.writeFile(path.join(root, 'pm notes/Acme/x.md'), '# x');
  await fs.writeFile(path.join(root, 'Acme/y.md'), '# y');
  assert.deepEqual(await markdownFiles(root, root), ['Acme/y.md']);
  assert.deepEqual(await clientFolders(root), ['Acme']);
  assert.deepEqual((await findUnlinked(root, new Set())).map((item) => item.path), ['Acme']);
  assert.equal(cleanNotePath('pm notes/Acme/x.md'), null);
  await fs.rm(root, { recursive: true });
});
