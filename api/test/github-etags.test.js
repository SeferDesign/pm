import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEtagCache, fetchRepoIssues } from '../src/sources/github.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

/** A GitHub that answers a list with an ETag, and 304 to a request that brings it back while nothing changed. */
function github() {
  const state = { issues: [{ number: 1, title: 'One', state: 'open' }], etag: '"v1"', calls: [], full: 0 };
  const fetch = async (url, options = {}) => {
    const path = new URL(url).pathname;
    const sent = options.headers?.['If-None-Match'] ?? null;
    state.calls.push({ path, sent, token: String(options.headers?.Authorization || '').replace('Bearer ', '') });
    if (path.endsWith('/issues') || path.endsWith('/pulls')) {
      if (sent === state.etag) return { ok: false, status: 304, headers: new Headers({ etag: state.etag }), json: async () => { throw new Error('no body'); } };
      state.full += 1;
      return { ok: true, status: 200, headers: new Headers({ etag: state.etag }), json: async () => (path.endsWith('/pulls') ? [] : state.issues) };
    }
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
  };
  return { state, fetch };
}

test('a list GitHub says has not changed is asked for with its ETag and read from memory when it answers 304', async () => {
  const { state, fetch } = github();
  const etags = createEtagCache();
  const first = await fetchRepoIssues('o/r', { token: 'x', fetch, etags });
  assert.deepEqual(first.map((task) => task.title), ['One']);
  assert.equal(state.calls[0].sent, null);

  const again = await fetchRepoIssues('o/r', { token: 'x', fetch, etags });
  assert.deepEqual(again.map((task) => task.title), ['One']);
  assert.equal(state.calls.find((call, index) => index > 0 && call.path.endsWith('/issues')).sent, '"v1"');
  assert.equal(state.full, 1, 'the list was sent once');

  // A change moves the ETag: the new list is read, and kept.
  state.issues = [{ number: 1, title: 'One, renamed', state: 'open' }];
  state.etag = '"v2"';
  assert.deepEqual((await fetchRepoIssues('o/r', { token: 'x', fetch, etags })).map((task) => task.title), ['One, renamed']);
  assert.deepEqual((await fetchRepoIssues('o/r', { token: 'x', fetch, etags })).map((task) => task.title), ['One, renamed']);
  assert.equal(state.full, 2);
});

test('the ETags are kept apart by token, forgotten after half an hour, bounded, and never held in the clear', async () => {
  const { state, fetch } = github();
  let time = 0;
  const etags = createEtagCache({ limit: 2, now: () => time });
  await fetchRepoIssues('o/r', { token: 'first-token', fetch, etags });
  // Another account has its own: it is asked in full, not with the first one's ETag.
  state.calls.length = 0;
  await fetchRepoIssues('o/r', { token: 'second-token', fetch, etags });
  assert.equal(state.calls[0].sent, null);
  // The first one's is still there... but a read that follows half an hour later is in full.
  state.calls.length = 0;
  time = 31 * 60_000;
  await fetchRepoIssues('o/r', { token: 'first-token', fetch, etags });
  assert.equal(state.calls[0].sent, null);
  assert.equal(etags.size <= 2, true);
  // No key holds a token.
  const keys = [];
  const probe = { get: (key) => { keys.push(key); }, set: (key) => { keys.push(key); } };
  await fetchRepoIssues('o/r', { token: 'secret-token', fetch, etags: probe });
  assert.ok(keys.length && keys.every((key) => !key.includes('secret-token')));
  // Turned off, every read is in full.
  state.calls.length = 0;
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null });
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags: null });
  assert.ok(state.calls.every((call) => call.sent === null));
});

test('an assigned-only read keeps its pull request list in step too, and a sync counts the 304s it got', async () => {
  const { state, fetch } = github();
  const etags = createEtagCache();
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags, assignee: 'rob' });
  state.calls.length = 0;
  await fetchRepoIssues('o/r', { token: 'x', fetch, etags, assignee: 'rob' });
  assert.deepEqual(state.calls.filter((call) => /\/(issues|pulls)$/.test(call.path)).map((call) => call.sent), ['"v1"', '"v1"']);

  // Through a sync: the second one is the same tasks, with nothing written.
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: false });
  const lines = [];
  const info = console.info;
  console.info = (line) => lines.push(line);
  process.env.SYNC_TIMING = '1';
  try {
    const sources = ['github'];
    const settings = { githubToken: 'sync-token-for-etags' };
    await runSync(store, { sources, settings, fetch });
    await runSync(store, { sources, settings, fetch });
  } finally {
    console.info = info;
    delete process.env.SYNC_TIMING;
  }
  assert.match(lines[0], /^sync github: 1 tasks, \d+ requests, [\d.]+ s$/);
  assert.match(lines[1], /^sync github: 1 tasks, \d+ requests \(1 not modified\), [\d.]+ s$/);
});
