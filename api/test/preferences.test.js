// SDC-84: which sidebar sections are folded away is saved per person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

async function setup() {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth: { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: 'k', appUrl: 'https://pm.localhost' } });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  return { one: as('user-key-1'), two: as('user-key-2') };
}

test('each person folds away their own sidebar sections', async () => {
  const { one, two } = await setup();
  assert.deepEqual((await one('GET', '/preferences')).json().collapsed_sections, []);
  const saved = (await one('PATCH', '/preferences', { collapsed_sections: ['system', 'library', 'library'] })).json();
  assert.deepEqual(saved.collapsed_sections, ['library', 'system']);
  assert.deepEqual((await one('GET', '/preferences')).json().collapsed_sections, ['library', 'system']);
  assert.deepEqual((await two('GET', '/preferences')).json().collapsed_sections, []);
  assert.deepEqual((await one('PATCH', '/preferences', { collapsed_sections: [] })).json().collapsed_sections, []);
});

test('only the sidebar sections can be folded away', async () => {
  const { one } = await setup();
  assert.equal((await one('PATCH', '/preferences', { collapsed_sections: ['nope'] })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { collapsed_sections: 'library' })).statusCode, 400);
});

// SDC-122: the terminal and the editor a person opens work in are saved per person, and each launch carries them.
test('each person picks their own terminal and editor, with Rex and Zed until they do', async () => {
  const { one, two } = await setup();
  const first = (await one('GET', '/preferences')).json();
  assert.deepEqual([first.terminal_app, first.editor_app], ['rex', 'zed']);
  assert.deepEqual([first.terminal_apps, first.editor_apps], [['rex', 'ghostty', 'iterm', 'terminal'], ['zed', 'vscode']]);
  const saved = (await one('PATCH', '/preferences', { terminal_app: 'ghostty', editor_app: 'vscode' })).json();
  assert.deepEqual([saved.terminal_app, saved.editor_app], ['ghostty', 'vscode']);
  // Folding a section keeps them, and the other person is untouched.
  const folded = (await one('PATCH', '/preferences', { collapsed_sections: ['system'] })).json();
  assert.deepEqual([folded.collapsed_sections, folded.terminal_app, folded.editor_app], [['system'], 'ghostty', 'vscode']);
  assert.deepEqual([(await two('GET', '/preferences')).json().terminal_app, (await two('GET', '/preferences')).json().editor_app], ['rex', 'zed']);
  assert.equal((await one('PATCH', '/preferences', { terminal_app: 'warp' })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { editor_app: 'vim' })).statusCode, 400);
  assert.equal((await one('GET', '/preferences')).json().terminal_app, 'ghostty');
});

test('a launch carries the terminal or editor of the person who queued it', async () => {
  const store = new MemoryStore();
  for (const id of [1, 2]) {
    store.users.push({ id, email: `user${id}@example.test`, encrypted_password: 'x', otp_required_for_login: false });
    await store.createApiKey(id, { label: 'test', key: `user-key-${id}` });
  }
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: 1, slug: 'site', name: 'Site', repos: ['/Users/me/site'] });
  await store.upsertTask({ client_id: 1, project_id: project.id, source: 'github', scope: 'github:acme/site', external_id: 'acme/site#7', title: 'Fix', state: 'open', status: 'open', kind: 'issue', seen_at: 'a' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), oauth: { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: 'k', appUrl: 'https://pm.localhost' } });
  const as = (name) => (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: `Bearer ${name}` }, payload });
  const [one, two] = [as('user-key-1'), as('user-key-2')];
  await one('PATCH', '/preferences', { terminal_app: 'iterm', editor_app: 'vscode' });
  const task = { id: 1 };
  const options = async (who, action) => (await who('POST', '/launches', { task_id: task.id, action })).json().launch;
  assert.deepEqual((await options(one, 'terminal')).options, { terminal: 'iterm' });
  assert.deepEqual((await options(one, 'editor')).options, { editor: 'vscode' });
  // Only the owner starts anything on the Mac.
  assert.equal((await two('POST', '/launches', { task_id: task.id, action: 'terminal' })).statusCode, 403);
  // What was called `rex` is a terminal launch now.
  const legacy = await options(one, 'rex');
  assert.deepEqual([legacy.action, legacy.options], ['terminal', { terminal: 'iterm' }]);
  // Agents that run in a terminal go to the person's terminal too; T3 Code runs in its own app.
  assert.equal((await options(one, 'claude')).options.terminal, 'iterm');
  assert.equal((await options(one, 't3')).options.terminal, undefined);
});

// SDC-133: what a task's row shows is saved per person, everything on until turned off.
test('each person chooses what a task row shows, with everything on until they turn it off', async () => {
  const { one, two } = await setup();
  const first = (await one('GET', '/preferences')).json();
  assert.deepEqual(first.task_preview_items, ['agent', 'pull_request', 'client', 'project', 'source', 'source_logo', 'assigned', 'dates']);
  assert.deepEqual(first.task_preview_items.filter((item) => !first.task_preview[item]), ['client', 'source']);
  const saved = (await one('PATCH', '/preferences', { task_preview: { source: false, dates: false } })).json();
  assert.deepEqual(Object.entries(saved.task_preview).filter(([, shown]) => !shown).map(([item]) => item), ['client', 'source', 'dates']);
  // A second change keeps the first, other settings keep it too, and the other person is untouched.
  const more = (await one('PATCH', '/preferences', { task_preview: { agent: false, source: true } })).json();
  assert.deepEqual(Object.entries(more.task_preview).filter(([, shown]) => !shown).map(([item]) => item), ['agent', 'client', 'dates']);
  assert.equal((await one('PATCH', '/preferences', { terminal_app: 'iterm' })).json().task_preview.agent, false);
  assert.equal(Object.values((await two('GET', '/preferences')).json().task_preview).filter((shown) => !shown).length, 2);
  assert.equal((await one('PATCH', '/preferences', { task_preview: { nope: true } })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { task_preview: { agent: 'no' } })).statusCode, 400);
  assert.equal((await one('PATCH', '/preferences', { task_preview: ['agent'] })).statusCode, 400);
});
