import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { researchComment } from '../src/research.js';

const auth = { authorization: 'Bearer t' };

async function setup(source, task, settings) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source, scope: `${source}:project:1`, state: 'open', seen_at: 'z', ...task });
  const calls = [];
  const app = (fetch) => createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), fetch: async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    return fetch(url, options);
  } });
  return { calls, app };
}
const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });
const list = (app) => inject(app, { method: 'GET', url: '/v1/tasks/1/comments', headers: auth });
const add = (app, body) => inject(app, { method: 'POST', url: '/v1/tasks/1/comments', headers: auth, payload: { body } });

test('GitHub: the conversation is read oldest first and a comment is added as Markdown', async () => {
  const { calls, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = app(async (url, options = {}) => {
    if (options.method === 'POST') return ok({ id: 3, body: 'Hi ![image](https://cdn.example.com/a.png)', user: { login: 'rob' }, created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', html_url: 'https://github.com/acme/app/issues/7#issuecomment-3' });
    return ok([
      { id: 2, body: 'Second', user: { login: 'ann', avatar_url: 'https://a.example.com/ann.png' }, created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
      { id: 1, body: 'First', user: { login: 'rob' }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', html_url: 'https://github.com/acme/app/issues/7#issuecomment-1' }
    ]);
  });
  const read = await list(server);
  assert.equal(read.statusCode, 200);
  assert.deepEqual(read.json().map((comment) => [comment.id, comment.author, comment.body]), [['1', 'rob', 'First'], ['2', 'ann', 'Second']]);
  assert.equal(read.json()[1].avatar_url, 'https://a.example.com/ann.png');
  assert.equal(calls.at(-1).url, 'https://api.github.com/repos/acme/app/issues/7/comments?per_page=100&page=1');
  const made = await add(server, '  Hi ![image](https://cdn.example.com/a.png)\r\n');
  assert.equal(made.statusCode, 201);
  assert.deepEqual([made.json().id, made.json().message], ['3', 'Commented on acme/app#7']);
  assert.deepEqual(calls.at(-1), { url: 'https://api.github.com/repos/acme/app/issues/7/comments', method: 'POST', body: { body: 'Hi ![image](https://cdn.example.com/a.png)' } });
});

test('ClickUp: comments are read from the task and written as comment_text', async () => {
  const { calls, app } = await setup('clickup', { external_id: 'abc', title: 'Copy' }, { clickupToken: 'pk_1' });
  const server = app(async (url, options = {}) => (options.method === 'POST'
    ? ok({ id: 9, hist_id: 'h', date: '1767312000000' })
    : ok({ comments: [{ id: 5, comment_text: 'Newer', user: { username: 'ann' }, date: '1767312000000' }, { id: 4, comment_text: 'Older', user: { username: 'rob', profilePicture: 'https://a.example.com/rob.png' }, date: '1767225600000' }] })));
  const read = await list(server);
  assert.deepEqual(read.json().map((comment) => [comment.id, comment.author, comment.body]), [['4', 'rob', 'Older'], ['5', 'ann', 'Newer']]);
  assert.equal(read.json()[0].created_at, '2026-01-01T00:00:00.000Z');
  const made = await add(server, 'Done on staging');
  assert.deepEqual([made.statusCode, made.json().id, made.json().body], [201, '9', 'Done on staging']);
  assert.deepEqual(calls.at(-1), { url: 'https://api.clickup.com/api/v2/task/abc/comment', method: 'POST', body: { comment_text: 'Done on staging', notify_all: false } });
});

test('Linear: comments are read from the issue and made with commentCreate; a read-only account is told to reconnect', async () => {
  const { calls, app } = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  let allowWrites = true;
  const server = app(async (url, options) => {
    const { query } = JSON.parse(options.body);
    if (query.startsWith('mutation')) {
      return allowWrites
        ? ok({ data: { commentCreate: { success: true, comment: { id: 'c2', body: 'Hello', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', url: 'https://linear.app/x/issue/ENG-5#comment-c2', user: { name: 'Rob', displayName: 'rob' } } } } })
        : ok({ errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }] });
    }
    if (query.includes('comments(')) {
      return ok({ data: { issue: { id: 'uuid-5', comments: { nodes: [
        { id: 'c2', body: 'Later', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', user: { name: 'Ann Lee', displayName: 'ann', avatarUrl: 'https://a.example.com/ann.png' } },
        { id: 'c1', body: 'Bot says hi', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', user: null, botActor: { name: 'Deploys' } }
      ] } } } });
    }
    return ok({ data: { issue: { id: 'uuid-5' } } });
  });
  const read = await list(server);
  assert.deepEqual(read.json().map((comment) => [comment.id, comment.author, comment.body]), [['c1', 'Deploys', 'Bot says hi'], ['c2', 'ann', 'Later']]);
  const made = await add(server, 'Hello');
  assert.deepEqual([made.statusCode, made.json().author, made.json().message], [201, 'rob', 'Commented on ENG-5']);
  assert.deepEqual(calls.at(-1).body.variables, { input: { issueId: 'uuid-5', body: 'Hello' } });
  allowWrites = false;
  const refused = await add(server, 'Again');
  assert.equal(refused.statusCode, 502);
  assert.match(refused.json().error, /only allows reading\. Connect it again under Accounts/);
});

test('a comment needs text, and sources pm cannot comment on are told so', async () => {
  const github = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const server = github.app(async () => ok({}));
  assert.equal((await add(server, '   ')).statusCode, 400);
  assert.equal((await inject(server, { method: 'POST', url: '/v1/tasks/1/comments', headers: auth, payload: {} })).statusCode, 400);
  assert.equal((await add(server, 'x'.repeat(65_001))).statusCode, 400);
  const jira = await setup('jira', { external_id: 'APP-9', title: 'Ship' }, { tokenKey: 'test-key' });
  const jserver = jira.app(async () => ok({}));
  assert.equal((await list(jserver)).statusCode, 409);
  const refused = await add(jserver, 'Hi');
  assert.deepEqual([refused.statusCode, refused.json().error], [409, 'pm can\'t add comments to Jira tasks']);
  assert.equal(jira.calls.length, 0);
});

test('a comment the AI posted (it ends with the AI\'s own line) says by_ai; one that only quotes it does not', async () => {
  const { app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue', title: 'Bug' }, { githubToken: 'gh' });
  const aiText = researchComment('Try Twenty');
  const server = app(async () => ok([
    { id: 1, body: aiText, user: { login: 'rob' }, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    { id: 2, body: `> ${aiText.split('\n').join('\n> ')}\n\nThanks, that helps`, user: { login: 'rob' }, created_at: '2026-01-02T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' },
    { id: 3, body: 'Plain', user: { login: 'ann' }, created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z' }
  ]));
  assert.deepEqual((await list(server)).json().map((comment) => comment.by_ai), [true, false, false]);
});

test('a comment the AI posted is still told when the source rewrote its Markdown (Linear: *italic*, a *** rule, a mention first)', async () => {
  const { app } = await setup('linear', { external_id: 'ENG-5', title: 'Fix' }, { linearToken: 'lin_api_1' });
  const rewritten = '[@rob](https://linear.app/u/rob)\n\nThe AI replied:\n\n***\n\nTry Twenty\n\n***\n\n*Start a reply with `/ai` to ask the AI more.*\n';
  const server = app(async () => ok({ data: { issue: { id: 'i', comments: { nodes: [
    { id: 'c1', body: rewritten, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', user: { name: 'Rob' } },
    { id: 'c2', body: 'Start a reply with `/ai` to ask the AI more. is what it says; thanks', createdAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', user: { name: 'Rob' } }
  ] } } } }));
  assert.deepEqual((await list(server)).json().map((comment) => comment.by_ai), [true, false]);
});
