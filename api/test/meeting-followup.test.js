import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { followUpTasksRequest, meetingAttendees, meetingDate } from '../src/workflows/follow-up.js';
import { readNoteTasks } from '../src/pm-notes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup({ online = true } = {}) {
  const store = new MemoryStore();
  const acme = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}) });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  if (online) await store.setSetting('agent_seen_at', new Date().toISOString());
  return { store, acme, call };
}

const meeting = (call, acme) => call('POST', '/workflows/meeting', { client: acme.slug, title: 'Kickoff', date: '2030-06-10' });

test('a meeting made by the Meeting workflow waits for its follow-up, and finishing it says how it ended', async () => {
  const { call, acme } = await setup();
  const note = (await meeting(call, acme)).json();
  assert.equal(note.follow_up, 'pending');
  assert.equal((await call('GET', `/notes/pm/${note.id}`)).json().follow_up, 'pending');
  const other = (await call('POST', '/notes/pm', { title: 'Scratch', client: acme.slug })).json();
  assert.equal(other.follow_up, null);

  const overview = (await call('GET', '/overview')).json();
  assert.deepEqual(overview.workflows.follow_ups, { count: 1, notes: [{ id: note.id, title: 'Kickoff' }] });

  assert.deepEqual((await call('GET', '/workflows/meeting-followup')).json().map((item) => [item.id, item.follow_up, 'content' in item]), [[note.id, 'pending', false]]);
  assert.equal((await call('POST', `/workflows/meeting-followup/${note.id}/finish`, { status: 'maybe' })).statusCode, 400);
  const done = (await call('POST', `/workflows/meeting-followup/${note.id}/finish`, { status: 'done', tasks_created: 2, recap: true })).json();
  assert.deepEqual([done.status, done.tasks_created], ['done', 2]);
  assert.ok(done.recap_at && done.done_at);
  assert.equal((await call('GET', `/notes/pm/${note.id}`)).json().follow_up, 'done');
  assert.deepEqual((await call('GET', '/overview')).json().workflows.follow_ups, { count: 0, notes: [] });
  assert.deepEqual((await call('GET', '/workflows/meeting-followup')).json(), []);
});

test('a note the Mac made for a recorded meeting waits for its follow-up when it says so', async () => {
  const { call, acme } = await setup();
  const plain = (await call('POST', '/notes/pm', { title: 'Plain', client: acme.slug })).json();
  const recorded = (await call('POST', '/notes/pm', { title: 'Standup', client: acme.slug, meeting: true })).json();
  assert.equal(plain.follow_up, null);
  assert.equal(recorded.follow_up, 'pending');
  // An old note is never made pending behind your back: following up on it starts a row only when you ask.
  const listed = (await call('GET', '/notes/pm')).json();
  assert.deepEqual(listed.map((note) => [note.title, note.follow_up]).sort(), [['Plain', null], ['Standup', 'pending']]);
});

test('AI proposes the action items and pm makes none of them: asking and reading create no tasks', async () => {
  const { store, call, acme } = await setup();
  await store.upsertTask({ source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open', client_id: acme.id, external_id: 'A-1', title: 'Existing' });
  const note = (await meeting(call, acme)).json();
  await call('PUT', `/notes/pm/${note.id}`, { content: '# Kickoff\n\n**Client:** Acme Co\n**Date:** 2030-06-10\n**Attendees:** Dana Lee, Sam Patel and Priya\n\n## Action items\n\n- Send the quote by Friday\n- Dana to send the logos\n' });
  const asked = await call('POST', `/workflows/meeting-followup/${note.id}/tasks`);
  assert.equal(asked.statusCode, 202);
  const launch = await store.getLaunch(asked.json().id);
  assert.equal(launch.options.purpose, 'note-tasks');
  assert.match(launch.options.request.prompt, /Meeting date: 2030-06-10/);
  assert.ok(launch.options.request.schema.properties.tasks.items.properties.waiting_on);
  await store.finishLaunch(launch.id, { ok: true, output: { tasks: [
    { title: 'Send the quote', body: '', from_action_items: true, due_date: '2030-06-14' },
    { title: 'Get the logos from Dana', body: '', from_action_items: true, waiting_on: ' Dana Lee ', due_date: 'next week' }
  ] } });
  const answer = (await call('GET', `/notes/pm/suggestions/${launch.id}`)).json();
  assert.deepEqual(answer.tasks, [
    { title: 'Send the quote', body: '', due_date: '2030-06-14' },
    { title: 'Get the logos from Dana', body: '', waiting_on: 'Dana Lee' }
  ]);
  assert.deepEqual((await store.listTasks({ state: 'all', limit: 100 })).map((task) => task.title), ['Existing']);
  const meta = (await call('GET', `/workflows/meeting-followup/${note.id}`)).json();
  assert.deepEqual([meta.attendees, meta.date, meta.status], [['Dana Lee', 'Sam Patel', 'Priya'], '2030-06-10', 'pending']);
});

test('the recap is a draft read from the shared drafts route, and asking needs pm agent', async () => {
  const offline = await setup({ online: false });
  const note = (await meeting(offline.call, offline.acme)).json();
  const refused = await offline.call('POST', `/workflows/meeting-followup/${note.id}/recap`);
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /pm agent/);
  assert.equal((await offline.call('POST', `/workflows/meeting-followup/${note.id}/tasks`)).statusCode, 409);

  const { store, call, acme } = await setup();
  const made = (await meeting(call, acme)).json();
  const asked = (await call('POST', `/workflows/meeting-followup/${made.id}/recap`)).json();
  const launch = await store.getLaunch(asked.id);
  assert.equal(launch.options.purpose, 'meeting-recap');
  await store.finishLaunch(launch.id, { ok: true, output: { subject: 'Kickoff recap', body: 'Thanks all.' } });
  const draft = (await call('GET', `/workflows/drafts/${launch.id}`)).json();
  assert.deepEqual([draft.ref, draft.draft], [made.id, { subject: 'Kickoff recap', body: 'Thanks all.' }]);
});

test('the attendees and the day are read from the note, and a task hint that is not a day is dropped', () => {
  assert.deepEqual(meetingAttendees('**Attendees:** Dana, Sam; Priya & Lee\n'), ['Dana', 'Sam', 'Priya', 'Lee']);
  assert.deepEqual(meetingAttendees('# Notes\n'), []);
  assert.equal(meetingDate('**Date:** 2030-06-10\n'), '2030-06-10');
  assert.equal(meetingDate('**Date:** soon\n'), null);
  assert.deepEqual(readNoteTasks({ tasks: [{ title: 'A', due_date: '2030-02-31x' }, { title: 'B', due_date: '2030-13-45' }] }), [{ title: 'A', body: '' }, { title: 'B', body: '' }]);
  const request = followUpTasksRequest({ note: { title: 'T', content: 'hello' }, meetingDay: '2030-06-10' });
  assert.match(request.system, /waiting_on/);
});
