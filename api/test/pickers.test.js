import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { clearDirectoryCache, listClickupLocations, listGithubRepos } from '../src/directory.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

test('a pick is queued for the agent with its options, and hands back the chosen path', async () => {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const offline = await inject(app, { method: 'POST', url: '/v1/picks', headers: auth, payload: { kind: 'folder' } });
  assert.equal(offline.statusCode, 409);
  await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } });
  const created = await inject(app, { method: 'POST', url: '/v1/picks', headers: auth, payload: { kind: 'file', prompt: 'Choose the notes file', start: '/Users/me/notes', extensions: ['md'] } });
  assert.equal(created.statusCode, 201);
  const { pick } = created.json();
  assert.equal(pick.status, 'queued');

  const claim = (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } })).json();
  assert.deepEqual([claim.launch.action, claim.launch.title, claim.launch.options], ['pick', 'Choose the notes file', { kind: 'file', start: '/Users/me/notes', extensions: ['md'] }]);
  await inject(app, { method: 'POST', url: `/v1/launches/${claim.launch.id}/finish`, headers: auth, payload: { ok: true, message: 'Chosen', url: '/Users/me/notes/acme/site.md' } });

  const done = (await inject(app, { url: `/v1/picks/${pick.id}`, headers: auth })).json();
  assert.deepEqual([done.status, done.path], ['done', '/Users/me/notes/acme/site.md']);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/picks', headers: auth, payload: { kind: 'disk' } })).statusCode, 400);
});

test('repositories from every account are merged, newest first, and one failing account is reported', async () => {
  clearDirectoryCache();
  const fetch = async (url, { headers }) => {
    if (headers.Authorization === 'Bearer broken') return { ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) };
    const mine = headers.Authorization === 'Bearer work'
      ? [{ full_name: 'acme/site', pushed_at: '2026-12-01' }, { full_name: 'acme/old', archived: true }]
      : [{ full_name: 'acme/site', pushed_at: '2026-12-01' }, { full_name: 'me/blog', pushed_at: '2026-12-05', private: true }];
    return { ok: true, json: async () => mine };
  };
  const result = await listGithubRepos([
    { accountId: 1, label: 'work', token: 'work' }, { accountId: 2, label: 'me', token: 'me' }, { accountId: 3, label: 'gone', token: 'broken' }
  ], { fetch });
  assert.deepEqual(result.repos.map((repo) => [repo.full_name, repo.account]), [['me/blog', 'me'], ['acme/site', 'work']]);
  assert.deepEqual(result.problems, ['gone: GitHub repositories: Bad credentials']);
});

test('ClickUp locations list every space, folder and list with where it lives', async () => {
  clearDirectoryCache();
  const bodies = {
    '/team': { teams: [{ id: '1', name: 'Acme' }] },
    '/team/1/space': { spaces: [{ id: '10', name: 'Clients' }] },
    '/space/10/folder': { folders: [{ id: '20', name: 'Site', lists: [{ id: '30', name: 'Build' }, { id: '31', name: 'Old', archived: true }] }] },
    '/space/10/list': { lists: [{ id: '32', name: 'Inbox' }] },
    '/user': { user: { id: 7 } },
    '/team/1/task': { tasks: [
      { id: 't1', list: { id: '30', name: 'Build' }, space: { id: '10' } },
      { id: 't2', list: { id: '60', name: 'Personal List' }, space: { id: '90' } },
      { id: 't3', list: { id: '60', name: 'Personal List' }, space: { id: '90' } }
    ] },
    '/team/1/shared': { shared: { tasks: [], lists: [{ id: '40', name: 'Shared list two' }, { id: '32', name: 'Inbox' }, { id: '41', name: 'Gone', archived: true }], folders: [{ id: '50', name: 'Shared folder', lists: [{ id: '51', name: 'Shared list' }] }] } }
  };
  const fetch = async (url) => ({ ok: true, json: async () => bodies[url.replace('https://api.clickup.com/api/v2', '').split('?')[0]] });
  const { locations } = await listClickupLocations([{ accountId: 4, label: 'rob', token: 'tok' }], { fetch });
  assert.deepEqual(locations.map((item) => [item.kind, item.id, item.name, item.path]), [
    ['space', '10', 'Clients', 'Acme'],
    ['folder', '20', 'Site', 'Acme › Clients'],
    ['list', '30', 'Build', 'Acme › Clients › Site'],
    ['list', '32', 'Inbox', 'Acme › Clients'],
    ['folder', '50', 'Shared folder', 'Acme › Personal and shared with you'],
    ['list', '51', 'Shared list', 'Acme › Personal and shared with you › Shared folder'],
    ['list', '40', 'Shared list two', 'Acme › Personal and shared with you'],
    ['list', '60', 'Personal List', 'Acme › Personal and shared with you']
  ]);
});

test('ClickUp locations still list the spaces when the token cannot read what is shared', async () => {
  clearDirectoryCache();
  const bodies = { '/team': { teams: [{ id: '1', name: 'Acme' }] }, '/team/1/space': { spaces: [{ id: '10', name: 'Clients' }] }, '/space/10/folder': { folders: [] }, '/space/10/list': { lists: [] } };
  const fetch = async (url) => {
    const path = url.replace('https://api.clickup.com/api/v2', '').split('?')[0];
    return path === '/team/1/shared' ? { ok: false, status: 401, json: async () => ({ err: 'Not authorized' }) } : { ok: true, json: async () => bodies[path] };
  };
  const { locations, problems } = await listClickupLocations([{ accountId: 4, label: 'rob', token: 'tok' }], { fetch });
  assert.deepEqual(locations.map((item) => item.id), ['10']);
  assert.deepEqual(problems, []);
});

test('finished launches are pruned after 30 days, except the agents\' (kept for a year as the history of a task)', async () => {
  const { MySqlStore } = await import('../src/db/store.js');
  const queries = [];
  const store = new MySqlStore({ query: async (sql) => { queries.push(sql); return [{ affectedRows: 3 }]; } });
  assert.equal(await store.pruneLaunches(), 3);
  assert.match(queries[0], /INTERVAL 30 DAY AND action NOT IN \('t3', 'claude', 'codex', 'research', 'design'\)/);
  assert.match(queries[0], /INTERVAL 365 DAY/);
  assert.match(queries[0], /action = 'read-thread' AND finished_at < UTC_TIMESTAMP\(\) - INTERVAL 1 DAY/);
});
