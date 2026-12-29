// What the task, Needs Me and client pages show beyond the task itself: what happened to it, what an agent is working on, merging its pull
// request, the client's next meeting and when they last heard from you.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { demoGoogle, demoSources, seedDemo } from '../src/demo-data.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer secret' };
const key = 'test-key';
const today = new Date().toISOString().slice(0, 10);

async function demo() {
  const store = new MemoryStore();
  await seedDemo(store, { today, tokenKey: key });
  const app = createApp({ store, apiAccessToken: 'secret', settings: { tokenKey: key }, sync: async () => ({}), demo: demoSources, google: demoGoogle({ zone: 'UTC' }) });
  const call = async (method, url, payload) => inject(app, { method, url, payload, headers: auth });
  const get = async (url) => (await call('GET', url)).json();
  const id = (external) => store.tasks.find((task) => task.external_id === external).id;
  return { store, call, get, id };
}

test('a task says what happened to it, newest first, and its pull request can be previewed and merged', async () => {
  const { get, id } = await demo();
  const task = await get(`/v1/tasks/${id('lumenhealth/booking#118')}`);
  assert.deepEqual(task.activity.map((event) => event.text).sort(), ['Agent finished', 'Agent started', 'Pull request #121 opened'].sort());
  assert.deepEqual(task.activity, [...task.activity].sort((left, right) => right.at.localeCompare(left.at)));
  const details = await get(`/v1/tasks/${id('lumenhealth/booking#118')}/pull-request`);
  assert.equal(details.can_merge, true);
  assert.match(details.preview_url, /^https:\/\/preview\.example\.com/);
});

test('Needs Me says what agents are working on, apart from the count, and how many wait in each project', async () => {
  const { get, store } = await demo();
  const found = await get(`/v1/attention?today=${today}`);
  const working = found.working.map((item) => item.task.external_id).sort();
  assert.ok(working.includes('cu-86a1b5f') && working.includes('INT-2'), working.join());
  assert.equal(found.working.find((item) => item.task.external_id === 'INT-2').line, 'Drafting the second section');
  assert.ok(!found.sections.some((section) => section.items.some((item) => working.includes(item.task?.external_id))), 'one is listed once');
  assert.ok(Object.values(found.projects).reduce((sum, count) => sum + count, 0) <= found.count);
  const booking = store.projects.find((project) => project.slug === 'booking-app').id;
  assert.ok((await get(`/v1/attention?today=${today}&summary=true`)).projects[booking] > 0);
});

test('a client has its next meeting from the calendar, and remembers when an update went out', async () => {
  const { get, call } = await demo();
  const next = await get('/v1/clients/lumen-health/next');
  // The demo's calendar has no meeting tomorrow when tomorrow is at a weekend.
  if (next.next_meeting) assert.match(next.next_meeting.title, /Lumen Health/);
  const sent = (await call('POST', '/v1/clients/northwind-studio/update-sent', {})).json();
  assert.ok(sent.update_sent_at);
});

test('merging sends the commit that was looked at, and is refused when more was pushed', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.saveAccount({ provider: 'github', external_id: '1', login: 'demo', token_encrypted: encryptToken('tok', key) });
  const project = await store.createProject({ client_id: client.id, slug: 'one', name: 'One', github_repos: ['acme/one'] });
  const pull = await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'acme/one', external_id: 'acme/one#3', kind: 'pr', title: 'Ready', state: 'open', status: 'open', url: 'https://github.com/acme/one/pull/3', labels: [], assignees: [] });
  const merged = [];
  const answer = (body) => ({ ok: true, status: 200, headers: new Headers(), json: async () => body });
  const fetch = async (url, options = {}) => {
    if (options.method === 'PUT') { merged.push({ url: String(url), body: JSON.parse(options.body) }); return answer({ merged: true }); }
    return answer({ data: { repository: { viewerDefaultMergeMethod: 'SQUASH', viewerPermission: 'WRITE', pullRequest: { number: 3, url: 'https://github.com/acme/one/pull/3', state: 'OPEN', mergeable: 'MERGEABLE', commits: { nodes: [{ commit: { oid: 'abc' } }] } } } } });
  };
  const app = createApp({ store, apiAccessToken: 'secret', settings: { tokenKey: key }, sync: async () => ({}), fetch });
  const merge = (head_sha) => inject(app, { method: 'POST', url: `/v1/tasks/${pull.id}/pull-request/merge`, payload: { head_sha }, headers: auth });
  assert.equal((await merge('old')).statusCode, 409);
  assert.equal(merged.length, 0);
  assert.equal((await merge('abc')).statusCode, 200);
  assert.deepEqual(merged[0].body, { sha: 'abc', merge_method: 'squash' });
});
