// What keeps an idle pm quiet: nothing is bumped, sent or read again when nothing changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { clearEmailCache, readEmail } from '../src/email.js';
import { gmailScope, listInbox } from '../src/gmail.js';
import { startSyncWorker } from '../src/jobs/sync-worker.js';
import { createPulse, viewingWindowMs } from '../src/pulse.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check) {
  for (let tries = 0; tries < 600 && !check(); tries += 1) await wait(10);
  assert.ok(check(), 'gave up waiting');
}

test('the timed sync bumps the pulse only when what it read differs', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App', github_repos: ['acme/app'], assigned_only: false });
  let title = 'An issue';
  const fetch = async () => ({ ok: true, json: async () => [{ number: 1, title, state: 'open' }] });
  const pulse = createPulse();
  let runs = 0;
  const changed = [];
  const sync = async (held) => {
    const results = await runSync(held, { sources: ['github'], settings: { githubToken: 'gh' }, fetch, now: new Date(Date.UTC(2026, 11, 8, 10, runs)) });
    runs += 1;
    changed.push(results.changed);
    assert.equal(JSON.stringify(results).includes('changed'), false);
    return results;
  };
  const version = async () => {
    const stop = startSyncWorker(store, { minutes: 10, pulse, log: { warn() {}, error(error) { throw error; } }, sync });
    const before = runs;
    // The first look comes three seconds after the start; asking for one sooner is what the short interval does.
    await until(() => runs > before);
    await wait(20);
    stop();
    return pulse.version();
  };
  const first = await version();
  assert.equal(await version(), first);
  title = 'Renamed';
  assert.notEqual(await version(), first);
  assert.deepEqual(changed, [true, false, true]);
});

test('a usage report that says nothing new is not a change', async () => {
  const store = new MemoryStore();
  const pulse = createPulse();
  const app = createApp({ store, apiAccessToken: 't', pulse, sync: async () => ({}) });
  const row = { day: '2026-12-10', model: 'claude-sonnet-5-5', branch: 'b', input_tokens: 1, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 4, messages: 1, sessions: 1, cost_usd: 0.5 };
  const body = { host: 'mac', provider: 'claude', from: '2026-12-10', to: '2026-12-10', rows: [row], reading: { files: 1, messages: 1, skipped_lines: 0 } };
  const post = async (payload) => {
    assert.equal((await inject(app, { method: 'POST', url: '/v1/usage', headers: auth, payload })).statusCode, 201);
    await wait(5);
    return pulse.version();
  };
  const first = await post(body);
  assert.equal(await post(body), first);
  const second = await post({ ...body, rows: [{ ...row, output_tokens: 9 }] });
  assert.notEqual(second, first);
  // A row that went is a change too.
  assert.notEqual(await post({ ...body, rows: [] }), second);
});

test('a task whose page is open is told to the Mac helper until it stops being said', async () => {
  let now = 1_000_000;
  const pulse = createPulse({ now: () => now });
  const store = new MemoryStore();
  store.threadsToWatch = async () => [{ task_id: 7, thread_id: 'a', link: 'l' }, { task_id: 8, thread_id: 'b', link: 'l' }];
  const app = createApp({ store, apiAccessToken: 't', pulse, sync: async () => ({}) });
  const get = async (url) => (await inject(app, { url, headers: auth })).json();
  const claim = async (payload = {}) => (await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload })).json();
  assert.deepEqual((await claim()).viewed_tasks, []);
  // It does not count as an app being open: the sources are not read more often for it.
  assert.equal((await get('/v1/pulse?task=7')).viewing, false);
  assert.deepEqual((await claim()).viewed_tasks, [7]);
  assert.deepEqual((await get('/v1/threads/watch')).map((item) => item.viewed ?? false), [true, false]);
  // A held claim that knew of none answers at once.
  const began = Date.now();
  assert.deepEqual((await claim({ wait: 20, viewed_tasks: [] })).viewed_tasks, [7]);
  assert.ok(Date.now() - began < 5_000);
  now += viewingWindowMs + 1;
  assert.deepEqual((await claim()).viewed_tasks, []);
});

/** A Gmail with one conversation, counting what is asked of it. */
function fakeGmail() {
  const asked = { lists: 0, threads: 0, historyId: '1' };
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  asked.fetch = async (url) => {
    if (new URL(url).pathname.endsWith('/threads')) {
      asked.lists += 1;
      return ok({ threads: [{ id: 'x', historyId: asked.historyId }] });
    }
    asked.threads += 1;
    return ok({ id: 'x', messages: [{ id: 'm', labelIds: ['INBOX'], internalDate: '1700000000000', payload: { headers: [{ name: 'Subject', value: `v${asked.historyId}` }] } }] });
  };
  return asked;
}

test('a conversation that has not moved is not read from Gmail again', async () => {
  const gmail = fakeGmail();
  const read = async () => (await listInbox('tok', { fetch: gmail.fetch, account: { accountId: 91, label: 'me@example.com' } }))[0].subject;
  assert.deepEqual([await read(), await read(), gmail.lists, gmail.threads], ['v1', 'v1', 4, 1]);
  gmail.historyId = '2';
  assert.deepEqual([await read(), gmail.threads], ['v2', 2]);
});

test('a reader that accepts older mail (the app badge) lists the inbox no more often than it asks', async () => {
  clearEmailCache();
  const gmail = fakeGmail();
  const credentials = { google: [{ accountId: 92, token: 'tok', scopes: gmailScope, label: 'me@example.com' }] };
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  try {
    const read = (maxAge) => readEmail({ credentials, fetch: gmail.fetch, maxAge });
    await read(5 * 60_000);
    now += 4 * 60_000;
    await read(5 * 60_000);
    // Two searches a read: the inbox and the document comments.
    assert.equal(gmail.lists, 2);
    // Needs Me itself still wants it a minute old at most.
    await read();
    assert.equal(gmail.lists, 4);
    now += 5 * 60_000 + 1;
    await read(5 * 60_000);
    assert.equal(gmail.lists, 6);
  } finally {
    Date.now = real;
    clearEmailCache();
  }
});
