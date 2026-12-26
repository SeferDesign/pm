import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { readRecommendation, recommendRequest, taskMaterial } from '../src/recommend.js';
import { MemoryStore } from '../test-support/memory-store.js';

const choices = ['Mark done', 'Snooze', 'Waiting…'];

test('the request numbers the choices and fences what others wrote', () => {
  const material = taskMaterial({ task: { title: 'Send the logo', source: 'pm', state: 'open', body: 'x'.repeat(5000), new_reply: true }, comments: [{ author: 'Dana', created_at: '2026-12-16T10:00:00Z', body: 'It is in the shared folder.' }] });
  assert.match(material, /Task: Send the logo/);
  assert.match(material, /Someone replied/);
  assert.match(material, /Dana on 2026-12-16: It is in the shared folder\./);
  assert.ok(material.length < 2500);
  const request = recommendRequest({ choices, material, why: 'New replies', today: '2026-12-17' });
  assert.match(request.prompt, /1\. Mark done\n2\. Snooze\n3\. Waiting…/);
  assert.match(request.prompt, /Listed because: New replies/);
});

test('only one of the choices offered can be recommended', () => {
  assert.deepEqual(readRecommendation({ choice: 2, reason: ' Nothing to do\nuntil Friday. ' }, choices), { choice: 'Snooze', reason: 'Nothing to do until Friday.' });
  for (const output of [null, { choice: 0, reason: '' }, { choice: 4, reason: 'x' }, { choice: 'Delete' }, { choice: 1.5 }]) assert.equal(readRecommendation(output, choices), null);
});

test('a recommendation is asked of pm agent and read back, and there is none without it', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const task = await store.upsertTask({ client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', external_id: 'A-1', title: 'Send the logo' });
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {} });
  const call = (method, url, payload) => inject(app, { method, url, headers: { authorization: 'Bearer t' }, ...(payload !== undefined && { payload }) });

  const offline = await call('POST', '/v1/recommendations', { task_id: task.id, choices });
  assert.deepEqual(offline.json(), { id: null, status: 'done', choice: null, reason: null });

  await store.setSetting('agent_seen_at', new Date().toISOString());
  const asked = await call('POST', '/v1/recommendations', { task_id: task.id, choices, why: 'Overdue' });
  assert.equal(asked.statusCode, 202, asked.body);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Task: Send the logo/);
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, output: { choice: 2, reason: 'Not due yet.' } });
  assert.deepEqual((await call('GET', `/v1/recommendations/${asked.json().id}`)).json(), { id: asked.json().id, status: 'done', choice: 'Snooze', reason: 'Not due yet.' });

  // Asked again, with the choices in any order, it is answered from the first ask; other material is asked anew.
  const again = await call('POST', '/v1/recommendations', { task_id: task.id, choices: [...choices].reverse(), why: 'Overdue' });
  assert.equal(again.statusCode, 200, again.body);
  assert.deepEqual(again.json(), { id: asked.json().id, status: 'done', choice: 'Snooze', reason: 'Not due yet.' });
  const changed = await call('POST', '/v1/recommendations', { task_id: task.id, choices, why: 'New replies' });
  assert.equal(changed.statusCode, 202);
  assert.notEqual(changed.json().id, asked.json().id);
  assert.equal((await call('POST', '/v1/recommendations', { task_id: task.id, choices, why: 'New replies' })).json().id, changed.json().id);

  assert.equal((await call('POST', '/v1/recommendations', { context: 'An email', choices: ['Reply', 'Archive'] })).statusCode, 202);
  assert.equal((await call('POST', '/v1/recommendations', { task_id: task.id, choices: ['Only one'] })).statusCode, 400);
  assert.equal((await call('POST', '/v1/recommendations', { choices })).statusCode, 400);
  assert.equal((await call('GET', '/v1/recommendations/999')).statusCode, 404);
});
