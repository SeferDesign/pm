import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createLatestRelease } from '../src/release.js';
import { MemoryStore } from '../test-support/memory-store.js';

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const release = { tag_name: '2026.12.092', html_url: 'https://github.com/example/pm/releases/tag/2026.12.092', published_at: '2026-12-13T17:11:58Z' };

test('the newest release is read once, never while a request waits, and again only when it is old', async () => {
  let time = 0;
  const calls = [];
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, fetch: async (url) => { calls.push(url); return answer(release); } });
  assert.equal(reader.current(), null, 'the first request gets nothing and starts the read');
  await reader.settled();
  assert.deepEqual(reader.current(), { version: '2026.12.092', url: release.html_url, published_at: release.published_at });
  time += 30 * 60 * 1000;
  reader.current();
  assert.deepEqual(calls, ['https://api.github.com/repos/example/pm/releases/latest']);
  time += 31 * 60 * 1000;
  reader.current();
  await reader.settled();
  assert.equal(calls.length, 2);
});

test('a failed read keeps what was known and waits a minute; a repository that is not named is never asked', async () => {
  let time = 0;
  let fails = false;
  let calls = 0;
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, ttlMs: 1000, fetch: async () => { calls += 1; return fails ? answer({}, 500) : answer(release); } });
  reader.current();
  await reader.settled();
  fails = true;
  time += 2000;
  reader.current();
  await reader.settled();
  assert.equal(reader.current()?.version, '2026.12.092');
  assert.equal(calls, 2, 'not asked again straight after a failure');
  time += 61 * 1000;
  reader.current();
  await reader.settled();
  assert.equal(calls, 3);

  for (const repository of [undefined, '', 'not a repository', 'a/b/c']) {
    const unnamed = createLatestRelease({ repository, fetch: async () => { throw new Error('should not be asked'); } });
    assert.equal(unnamed.current(), null);
  }
});

test('a tag that is not a numbered release is ignored', async () => {
  const reader = createLatestRelease({ repository: 'example/pm', fetch: async () => answer({ tag_name: 'v2-beta', html_url: 'https://example.com' }) });
  reader.current();
  await reader.settled();
  assert.equal(reader.current(), null);
});

test('the pulse carries the newest release, and null where it is not known', async () => {
  const get = (app) => inject(app, { method: 'GET', url: '/v1/pulse', headers: { authorization: 'Bearer t' } }).then((response) => response.json());
  const plain = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  assert.equal((await get(plain)).latest_release, null);
  const known = { version: '2026.12.092', url: release.html_url, published_at: null };
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}), latestRelease: { current: () => known } });
  assert.deepEqual((await get(app)).latest_release, known);
});
