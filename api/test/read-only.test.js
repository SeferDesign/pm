import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { demoData, installReadOnly, readOnlyFetch, readOnlySources, blockedRequest } from '../src/read-only.js';
import { MemoryStore } from '../test-support/memory-store.js';

const reaches = [];
const fake = async (url, init = {}) => { reaches.push(`${init.method || 'GET'} ${url}`); return new Response('{}'); };

test('reads pass, and so does everything that is not a source', async () => {
  const guarded = readOnlyFetch(fake);
  for (const url of ['https://api.github.com/repos/acme/site/issues', 'https://api.clickup.com/api/v2/task/1', 'https://gmail.googleapis.com/gmail/v1/users/me/threads', 'https://acme.atlassian.net/rest/api/3/search/jql?jql=x']) {
    assert.equal((await guarded(url)).status, 200);
  }
  // The mail catcher, Apple's push service and pm itself are not sources.
  for (const method of ['POST', 'PUT', 'DELETE']) {
    assert.equal((await guarded('http://mailpit:8025/api', { method })).status, 200);
    assert.equal((await guarded('https://api.push.apple.com/3/device/x', { method })).status, 200);
  }
});

test('a change at a source is refused with a 403 that says why, and never leaves', async () => {
  reaches.length = 0;
  const guarded = readOnlyFetch(fake);
  const writes = [
    ['https://api.github.com/repos/acme/site/issues/7/comments', 'POST'],
    ['https://api.github.com/repos/acme/site/issues/7', 'PATCH'],
    ['https://api.clickup.com/api/v2/task/1', 'PUT'],
    ['https://api.clickup.com/api/v2/task/1', 'DELETE'],
    ['https://api.clickup.com/api/v2/team/1/webhook', 'POST'],
    ['https://acme.atlassian.net/rest/api/3/issue/X-1/transitions', 'POST'],
    ['https://www.googleapis.com/calendar/v3/calendars/primary/events', 'POST'],
    ['https://gmail.googleapis.com/gmail/v1/users/me/messages/send', 'POST']
  ];
  for (const [url, method] of writes) {
    await assert.rejects(guarded(url, { method, body: '{}' }), (error) => error.status === 403 && /Read-only environment/.test(error.message), `${method} ${url}`);
  }
  assert.deepEqual(reaches, []);
});

test('GraphQL queries and signing in to an account pass, mutations do not', async () => {
  const guarded = readOnlyFetch(fake);
  const post = (url, body) => guarded(url, { method: 'POST', body });
  assert.equal((await post('https://api.github.com/graphql', JSON.stringify({ query: '{ viewer { login } }' }))).status, 200);
  assert.equal((await post('https://api.linear.app/graphql', JSON.stringify({ query: 'query($id: String!) { issue(id: $id) { title } }' }))).status, 200);
  await assert.rejects(post('https://api.linear.app/graphql', JSON.stringify({ query: 'mutation { issueUpdate(id: "1", input: {}) { success } }' })), /Read-only/);
  await assert.rejects(post('https://api.github.com/graphql', JSON.stringify({ query: 'MUTATION { mergePullRequest(input: {}) { clientMutationId } }' })), /Read-only/);
  // A body that cannot be read is not trusted.
  await assert.rejects(post('https://api.github.com/graphql', new Uint8Array([1])), /Read-only/);
  for (const url of ['https://github.com/login/oauth/access_token', 'https://api.clickup.com/api/v2/oauth/token', 'https://api.linear.app/oauth/token', 'https://oauth2.googleapis.com/token']) {
    assert.equal((await post(url, 'grant_type=refresh_token')).status, 200, url);
  }
});

test('it is on only when asked, and goes on the global fetch once', () => {
  assert.equal(readOnlySources({}), false);
  assert.equal(readOnlySources({ SOURCES_READ_ONLY: '0' }), false);
  assert.equal(readOnlySources({ SOURCES_READ_ONLY: '1' }), true);
  assert.equal(blockedRequest('https://api.github.com/x', { method: 'DELETE' }), 'DELETE api.github.com');
  const original = globalThis.fetch;
  try {
    assert.equal(installReadOnly({}), false);
    assert.equal(globalThis.fetch, original);
    const log = console.log;
    console.log = () => {};
    try { assert.equal(installReadOnly({ SOURCES_READ_ONLY: '1' }), true); assert.equal(installReadOnly({ SOURCES_READ_ONLY: '1' }), false); } finally { console.log = log; }
    assert.equal(globalThis.fetch.real, original);
  } finally {
    globalThis.fetch = original;
  }
});

test('with demo data nothing goes to a source, not even a read or a sign-in', async () => {
  reaches.length = 0;
  const guarded = readOnlyFetch(fake, { offline: true });
  for (const [url, method] of [['https://api.github.com/user', 'GET'], ['https://api.linear.app/oauth/token', 'POST'], ['https://gmail.googleapis.com/gmail/v1/users/me/threads', 'GET']]) {
    await assert.rejects(guarded(url, { method }), (error) => error.status === 403 && /Demo data/.test(error.message), `${method} ${url}`);
  }
  assert.equal((await guarded('http://mailpit:8025/api')).status, 200);
  assert.deepEqual(reaches, ['GET http://mailpit:8025/api']);
  assert.equal(demoData({ DEMO_DATA: '1' }), true);
  assert.equal(readOnlySources({ DEMO_DATA: '1' }), true, 'demo data is read-only too');
  assert.equal(demoData({}), false);
});

test('the pulse says when the server only reads from the sources', async () => {
  const token = 'test-token';
  const app = createApp({ store: new MemoryStore(), apiAccessToken: token, sync: async () => ({}) });
  const ask = async () => (await inject(app, { url: '/v1/pulse', headers: { authorization: `Bearer ${token}` } })).json();
  assert.equal((await ask()).sources_read_only, undefined);
  process.env.SOURCES_READ_ONLY = '1';
  try { assert.equal((await ask()).sources_read_only, true); } finally { delete process.env.SOURCES_READ_ONLY; }
});
