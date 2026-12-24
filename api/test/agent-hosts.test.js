// SDC-220: a standby agent takes the AI's work while the Mac is offline, and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

function setup() {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = async (method, url, payload, headers = {}) => (await inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t', ...headers }, payload })).json();
  const claim = async (host, standby) => (await call('POST', '/launches/claim', { host, ...(standby && { standby }) })).launch;
  const seen = (key, secondsAgo) => store.setSetting(key, new Date(Date.now() - secondsAgo * 1000).toISOString());
  const queue = (action) => store.createLaunch({ action, title: action, options: action === 'ai' ? { request: {} } : {} });
  return { store, call, claim, seen, queue };
}

test('a standby is given nothing while the Mac is online', async () => {
  const { call, claim, queue } = setup();
  await claim('mac', false);
  await queue('ai');
  assert.equal(await claim('box', true), null);
  assert.equal((await claim('mac', false)).action, 'ai');
  const status = await call('GET', '/agent');
  assert.deepEqual([status.online, status.host, status.standby.online, status.standby.host, status.ai_online], [true, 'mac', true, 'box', true]);
});

test('with the Mac offline a standby takes the AI\'s work and leaves the rest', async () => {
  const { call, claim, seen, queue } = setup();
  await seen('agent_seen_at', 120);
  await queue('terminal');
  await queue('ai');
  assert.equal((await claim('box', true)).action, 'ai');
  assert.equal(await claim('box', true), null);
  const status = await call('GET', '/agent');
  assert.deepEqual([status.online, status.ai_online], [false, true]);
});

test('work the Mac left running goes to the standby after a while, and the Mac\'s late word on it is not heard', async () => {
  const { store, call, claim, seen, queue } = setup();
  const launch = await queue('research');
  await claim('mac', false);
  await seen('agent_seen_at', 120);
  assert.equal(await claim('box', true), null);
  await seen('agent_seen_at', 400);
  assert.equal((await claim('box', true)).id, launch.id);
  await call('POST', `/launches/${launch.id}/finish`, { ok: false, message: 'late' }, { 'x-pm-host': 'mac' });
  assert.equal((await store.getLaunch(launch.id)).status, 'running');
  await call('POST', `/launches/${launch.id}/finish`, { ok: false, message: 'no' }, { 'x-pm-host': 'box' });
  assert.equal((await store.getLaunch(launch.id)).status, 'failed');
});

test('a Mac in the middle of a plan is busy, not away', async () => {
  const { claim, seen, queue } = setup();
  await queue('ai');
  await claim('mac', false);
  await seen('agent_seen_at', 120);
  await queue('research');
  assert.equal(await claim('box', true), null);
});
