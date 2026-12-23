// SDC-239: "Update available" installs from pm's own repository on the Mac, through pm agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

function setup() {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer t' }, payload });
  return { store, call };
}

test('where pm\'s repository is on the Mac is a setting, kept as a clean absolute path', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/settings')).json().pm_repo, null);
  assert.equal((await call('PATCH', '/settings', { pm_repo: ' /Users/you/sites/pm/ ' })).json().pm_repo, '/Users/you/sites/pm');
  assert.equal((await call('PATCH', '/settings', { pm_repo: '~/sites/pm' })).json().pm_repo, '~/sites/pm');
  for (const bad of ['sites/pm', 'pm', '/a\nb', 5]) assert.equal((await call('PATCH', '/settings', { pm_repo: bad })).statusCode, 400, String(bad));
  assert.equal((await call('GET', '/settings')).json().pm_repo, '~/sites/pm');
  assert.equal((await call('PATCH', '/settings', { pm_repo: '' })).json().pm_repo, null);
});

test('an update is queued for the agent with the repository, once, and only when it can run', async () => {
  const { store, call } = setup();
  assert.equal((await call('POST', '/updates', { target: 'tv' })).statusCode, 400);
  // No repository set yet, then no agent running.
  assert.equal((await call('POST', '/updates', { target: 'mac' })).statusCode, 409);
  await call('PATCH', '/settings', { pm_repo: '/Users/you/sites/pm' });
  const offline = await call('POST', '/updates', { target: 'mac' });
  assert.equal(offline.statusCode, 409);
  assert.match(offline.json().error, /pm agent/);

  await store.setSetting('agent_seen_at', new Date().toISOString());
  const queued = await call('POST', '/updates', { target: 'iphone' });
  assert.equal(queued.statusCode, 202);
  const launch = await store.getLaunch(queued.json().id);
  assert.deepEqual([launch.action, launch.options], ['update', { repo: '/Users/you/sites/pm', target: 'iphone' }]);
  // A second tap while it is queued or running is refused; once it ends another can be sent, with the branch switch allowed.
  assert.equal((await call('POST', '/updates', { target: 'iphone' })).statusCode, 409);
  await store.claimLaunch();
  assert.equal((await call('POST', '/updates', { target: 'mac' })).statusCode, 409);
  await call('POST', `/launches/${launch.id}/finish`, { ok: true, message: 'On branch feature', output: { state: 'needs_switch', branch: 'feature', extra: 'ignored' } });
  assert.deepEqual((await call('GET', `/launches/${launch.id}`)).json().output, { state: 'needs_switch', branch: 'feature' });
  const again = await call('POST', '/updates', { target: 'iphone', switch: true });
  assert.equal(again.statusCode, 202);
  assert.equal((await store.getLaunch(again.json().id)).options.switch, true);
});

test('a running update says how far it is', async () => {
  const { store, call } = setup();
  await call('PATCH', '/settings', { pm_repo: '/Users/you/sites/pm' });
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const { id } = (await call('POST', '/updates', { target: 'mac' })).json();
  await store.claimLaunch();
  await call('POST', `/launches/${id}/progress`, { steps: ['Building PM…'], fraction: 0.4 });
  await call('POST', `/launches/${id}/progress`, { steps: ['Installing…'], fraction: 7 });
  await call('POST', `/launches/${id}/progress`, { steps: ['Still going'], fraction: 'most' });
  const { progress } = (await call('GET', `/launches/${id}`)).json();
  assert.deepEqual(progress.map((step) => [step.text, step.fraction]), [['Building PM…', 0.4], ['Installing…', 1], ['Still going', undefined]]);
});
