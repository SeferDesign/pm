import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { createLatestRelease } from '../src/release.js';
import { MemoryStore } from '../test-support/memory-store.js';

const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const release = { tag_name: '2026.12.092', html_url: 'https://github.com/example/pm/releases/tag/2026.12.092', published_at: '2026-12-13T17:11:58Z' };

test('the newest release is read once, never while a request waits, and again only when it is five minutes old', async () => {
  let time = 0;
  const calls = [];
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, fetch: async (url) => { calls.push(url); return answer(release); } });
  assert.equal(reader.current({ refresh: true }), null, 'the first request gets nothing and starts the read');
  await reader.settled();
  assert.deepEqual(reader.current({ refresh: true }), { version: '2026.12.092', url: release.html_url, published_at: release.published_at });
  time += 4 * 60 * 1000;
  reader.current({ refresh: true });
  assert.deepEqual(calls, ['https://api.github.com/repos/example/pm/releases/latest'], 'not read again inside five minutes');
  time += 61 * 1000;
  reader.current({ refresh: true });
  await reader.settled();
  assert.equal(calls.length, 2);
});

test('nothing is read for a request that is not from an open screen', async () => {
  let time = 0;
  let calls = 0;
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, fetch: async () => { calls += 1; return answer(release); } });
  assert.equal(reader.current(), null);
  await reader.settled();
  assert.equal(calls, 0, 'a request with no screen behind it (pm status) never starts a read');
  reader.current({ refresh: true });
  await reader.settled();
  time += 60 * 60 * 1000;
  assert.equal(reader.current()?.version, '2026.12.092', 'it still gets what is known, however old');
  await reader.settled();
  assert.equal(calls, 1, 'and an old answer is not renewed for it either');
});

test('a failed read keeps what was known and waits a minute; a repository that is not named is never asked', async () => {
  let time = 0;
  let fails = false;
  let calls = 0;
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, ttlMs: 1000, fetch: async () => { calls += 1; return fails ? answer({}, 500) : answer(release); } });
  reader.current({ refresh: true });
  await reader.settled();
  fails = true;
  time += 2000;
  reader.current({ refresh: true });
  await reader.settled();
  assert.equal(reader.current({ refresh: true })?.version, '2026.12.092');
  assert.equal(calls, 2, 'not asked again straight after a failure');
  time += 61 * 1000;
  reader.current({ refresh: true });
  await reader.settled();
  assert.equal(calls, 3);

  for (const repository of [undefined, '', 'not a repository', 'a/b/c']) {
    const unnamed = createLatestRelease({ repository, fetch: async () => { throw new Error('should not be asked'); } });
    assert.equal(unnamed.current({ refresh: true }), null);
  }
});

test('a tag that is not a numbered release is ignored', async () => {
  const reader = createLatestRelease({ repository: 'example/pm', fetch: async () => answer({ tag_name: 'v2-beta', html_url: 'https://example.com' }) });
  reader.current({ refresh: true });
  await reader.settled();
  assert.equal(reader.current({ refresh: true }), null);
});

test('the pulse carries the newest release, and null where it is not known', async () => {
  const get = (app) => inject(app, { method: 'GET', url: '/v1/pulse', headers: { authorization: 'Bearer t' } }).then((response) => response.json());
  const plain = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  assert.equal((await get(plain)).latest_release, null);
  const known = { version: '2026.12.092', url: release.html_url, published_at: null };
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}), latestRelease: { current: () => known } });
  assert.deepEqual((await get(app)).latest_release, known);

  const asked = [];
  const watching = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}), latestRelease: { current: (options) => { asked.push(Boolean(options?.refresh)); return known; } } });
  await get(watching);
  await inject(watching, { method: 'GET', url: '/v1/pulse?viewing=1', headers: { authorization: 'Bearer t' } });
  assert.deepEqual(asked, [false, true], 'only a pulse from an open screen lets the server read the release again');
});

test('a check someone asks for reads now, waits for the answer, and reuses a read under ten seconds old', async () => {
  let time = 0;
  let calls = 0;
  let fails = false;
  const reader = createLatestRelease({ repository: 'example/pm', now: () => time, fetch: async () => { calls += 1; return fails ? answer({}, 500) : answer(release); } });
  assert.deepEqual(await reader.check(), { release: { version: '2026.12.092', url: release.html_url, published_at: release.published_at }, ok: true }, 'the first answer has the release in it');
  time += 5000;
  await reader.check();
  assert.equal(calls, 1, 'a read ten seconds old or less is reused');
  time += 6000;
  fails = true;
  const failed = await reader.check();
  assert.equal(calls, 2, 'older than that, it reads again, even inside the five-minute window');
  assert.deepEqual([failed.release?.version, failed.ok], ['2026.12.092', false], 'a failed read says so and keeps what was known');
  time += 11000;
  fails = false;
  assert.equal((await reader.check()).ok, true, 'and a failure does not hold a check back the way it holds the timed read');
  assert.deepEqual(await createLatestRelease({ repository: '', fetch: async () => { throw new Error('should not be asked'); } }).check(), { release: null, ok: false });
});

test('POST /v1/release/check answers with the release the check read', async () => {
  const known = { version: '2026.12.092', url: release.html_url, published_at: null };
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', settings: {}, sync: async () => ({}), latestRelease: { current: () => null, check: async () => ({ release: known, ok: true }) } });
  const response = await inject(app, { method: 'POST', url: '/v1/release/check', headers: { authorization: 'Bearer t' } });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { latest_release: known, ok: true });
  const unauthenticated = await inject(app, { method: 'POST', url: '/v1/release/check' });
  assert.equal(unauthenticated.statusCode, 401);
});
