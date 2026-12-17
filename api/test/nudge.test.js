import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { fallbackNudge, nudgeLimit, nudgeRequest, readNudge } from '../src/nudge.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const waiting = { title: 'Send the signed contract', body: 'We need the signed PDF before the kickoff.', client_name: 'Acme Co', project_name: 'Site rebuild', hold_note: 'Dana at Acme', hold_since: '2026-12-03T09:00:00Z', follow_up_on: '2026-12-10' };

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open' };
  const add = async (external_id, extra = {}) => (await store.upsertTask({ ...base, external_id, title: external_id, ...extra })).id;
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {} });
  const call = (method, url, payload) => inject(app, { method, url, headers: auth, ...(payload !== undefined && { payload }) });
  return { store, add, call };
}

test('the chaser request names who the task waits on, how long and what it says', () => {
  const request = nudgeRequest({ task: waiting, today: '2026-12-17', model: 'sonnet' });
  assert.match(request.prompt, /Task: Send the signed contract/);
  assert.match(request.prompt, /Client: Acme Co, project Site rebuild/);
  assert.match(request.prompt, /Waiting on: Dana at Acme/);
  assert.match(request.prompt, /Waiting for 14 days/);
  assert.match(request.prompt, /follow-up was planned 7 days ago/);
  assert.match(request.prompt, /We need the signed PDF/);
  assert.deepEqual([request.model, request.schema.required], ['sonnet', ['message']]);
  // Nobody named, a long description, a follow-up that is today: no names invented, the description is cut.
  const bare = nudgeRequest({ task: { title: 'Logo files', body: 'x'.repeat(5000), follow_up_on: '2026-12-17' }, today: '2026-12-17' });
  assert.match(bare.prompt, /Waiting on: \(nobody is named\)/);
  assert.doesNotMatch(bare.prompt, /planned/);
  assert.ok(bare.prompt.length < 1800);
});

test('an AI answer is trimmed and capped, and the plain template greets the person named', () => {
  assert.equal(readNudge({ message: '  Hi Dana,\r\n\r\nAny news?  ' }), 'Hi Dana,\n\nAny news?');
  assert.equal(readNudge({ message: 'y'.repeat(nudgeLimit + 50) }).length, nudgeLimit);
  assert.equal(readNudge(null), '');
  assert.match(fallbackNudge(waiting), /^Hi Dana,\n\nJust checking in on "Send the signed contract"/);
  assert.match(fallbackNudge({ title: 'Logo files' }), /^Hi,\n/);
});

test('Nudge queues a question for AI through pm agent, and the answer is read back', async () => {
  const { store, add, call } = await setup();
  const id = await add('WAIT', { title: waiting.title, hold: 'waiting', hold_status: 'Todo', hold_note: waiting.hold_note, hold_since: waiting.hold_since, follow_up_on: waiting.follow_up_on });
  // No agent: an answer at once, with the template.
  const offline = await call('POST', `/v1/tasks/${id}/nudge`, {});
  assert.equal(offline.statusCode, 200, offline.body);
  assert.deepEqual([offline.json().status, offline.json().fallback, offline.json().id], ['done', true, null]);
  assert.match(offline.json().message, /^Hi Dana/);
  assert.match(offline.json().note, /pm agent/);

  await store.setSetting('agent_seen_at', new Date().toISOString());
  const asked = await call('POST', `/v1/tasks/${id}/nudge`, { today: '2026-12-17' });
  assert.equal(asked.statusCode, 202, asked.body);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Waiting on: Dana at Acme/);
  assert.equal((await call('GET', `/v1/tasks/nudges/${asked.json().id}`)).json().status, 'running');
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI answered', output: { message: ' Hi Dana, any news on the contract? ' } });
  const read = (await call('GET', `/v1/tasks/nudges/${asked.json().id}`)).json();
  assert.deepEqual([read.status, read.message, read.fallback, read.task_id], ['done', 'Hi Dana, any news on the contract?', false, id]);

  // An AI that fails still gives something to start from.
  const again = await call('POST', `/v1/tasks/${id}/nudge`, {});
  const second = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  await call('POST', `/v1/launches/${second.launch.id}/finish`, { ok: false, message: 'claude failed.' });
  const failed = (await call('GET', `/v1/tasks/nudges/${again.json().id}`)).json();
  assert.deepEqual([failed.status, failed.fallback], ['done', true]);
  assert.match(failed.message, /^Hi Dana/);
  assert.match(failed.note, /^claude failed, so this is a plain template/);
});

test('only a waiting task has a chaser, and only chasers are read back as chasers', async () => {
  const { store, add, call } = await setup();
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const open = await add('OPEN');
  const done = await add('DONE', { state: 'done', hold: 'waiting' });
  const wait = await add('WAIT', { hold: 'waiting', hold_status: 'Todo', follow_up_on: '2026-12-10' });
  assert.equal((await call('POST', `/v1/tasks/${open}/nudge`, {})).statusCode, 409);
  assert.equal((await call('POST', `/v1/tasks/${done}/nudge`, {})).statusCode, 409);
  assert.equal((await call('POST', `/v1/tasks/${wait}/nudge`, { today: 'tomorrow' })).statusCode, 400);
  assert.equal((await call('POST', '/v1/tasks/9999/nudge', {})).statusCode, 404);
  assert.equal((await call('GET', '/v1/tasks/nudges/9999')).statusCode, 404);
  // A launch of another kind is not a chaser.
  const other = await call('POST', '/v1/tasks/from-text', { text: '- Call Dana' });
  assert.equal((await call('GET', `/v1/tasks/nudges/${other.json().id}`)).statusCode, 404);
});
