import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { appBase, clearEventCache } from '../src/planning/service.js';
import { instantAt, toMinutes } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const tz = 'America/Chicago';
const DAY = '2030-06-12'; // a Wednesday far enough ahead that "now" never matters
const at = (time, day = DAY) => instantAt(day, toMinutes(time), tz).getTime();
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
test('a day before today, or a week that is over, cannot be planned', async () => {
  const { call } = await setup([], { agent: false });
  const day = await call('POST', '/plans', { kind: 'day', date: '2020-06-10' });
  assert.deepEqual([day.statusCode, day.json().error], [409, 'Plans cannot be made for a day before today']);
  const week = await call('POST', '/plans', { kind: 'week', date: '2020-06-10' });
  assert.deepEqual([week.statusCode, week.json().error], [409, 'Plans cannot be made for a week before today']);
  assert.equal((await call('POST', '/plans', { kind: 'day', date: DAY })).statusCode, 201);
});

test('an Apple app that asked with engine "device" answers the request itself: no agent, no queued launch, and the plan is marked as made on a device', async () => {
  const { call, store } = await setup([meeting], { agent: false });
  const drafting = (await call('POST', '/plans', { kind: 'day', date: DAY, engine: 'device' })).json();
  assert.equal(drafting.status, 'drafting');
  assert.match(drafting.device_request.prompt, /Call with Globex/);
  assert.match(drafting.device_request.system, /You plan a freelancer/);

  const answer = { summary: 'Footer first.', blocks: [{ task_id: 1, start: `${DAY}T08:30`, end: `${DAY}T09:30`, reason: 'overdue' }], deferred: [] };
  const done = (await call('POST', `/plans/${drafting.id}/proposal`, { output: answer })).json();
  assert.deepEqual([done.status, done.source, done.device_request], ['proposed', 'device', null]);
  assert.equal(store.plans[0].request, null);

  // A re-run and a revision work the same way, and without the engine an offline agent still means the rule-based plan.
  const again = (await call('POST', `/plans/${done.id}/rerun`, { engine: 'device' })).json();
  assert.equal(again.status, 'drafting');
  assert.ok(again.device_request);
  await call('POST', `/plans/${done.id}/proposal`, { error: 'the model could not' });
  const revised = (await call('POST', `/plans/${done.id}/revise`, { instruction: 'Keep the afternoon clear', engine: 'device', changes: true })).json();
  assert.equal(revised.status, 'drafting');
  assert.match(revised.device_request.prompt, /Keep the afternoon clear/);
  await call('POST', `/plans/${done.id}/proposal`, { error: 'the model could not' });
  assert.equal((await call('POST', `/plans/${done.id}/revise`, { instruction: 'Again' })).statusCode, 409);
  // Nothing was queued for an agent along the way (claiming also marks the agent as online, so this goes last).
  assert.equal((await call('POST', '/launches/claim', { host: 'mac' })).json().launch, null);
});

/** A Google that remembers what was written to it. */
function fakeGoogle(events = []) {
  const written = { created: [], patched: [], removed: [] };
  const calendars = [
    { google_id: 'primary-id', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true },
    { google_id: 'holidays', name: 'Holidays', color: '#aaa', access_role: 'reader', is_primary: false, include_busy: false }
  ];
  return {
    written,
    google: {
      ...realGoogle,
      listCalendarList: async () => calendars,
      listEvents: async (token, calendar) => events.filter((event) => event.calendar_id === calendar.google_id),
      insertEvent: async (token, calendarId, body) => { const id = `ev${written.created.length + 1}`; written.created.push({ id, calendarId, body }); return { id }; },
      patchEvent: async (token, calendarId, id, body) => { written.patched.push({ id, calendarId, body }); return { id }; },
      removeEvent: async (token, calendarId, id) => { written.removed.push({ id, calendarId }); }
    }
  };
}

async function setup(events = [], { agent = true, by = 'task' } = {}) {
  clearEventCache();
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const base = { client_id: client.id, project_id: 1, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Fix the footer', state: 'active', due_date: '2030-06-11', estimate_minutes: 60 });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Write the launch copy', state: 'open', planned_for: DAY });
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Backlog thing', state: 'open' });
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  const { google, written } = fakeGoogle(events);
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  if (agent) await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: auth, payload: { host: 'mac' } });
  const call = async (method, url, payload, headers) => inject(app, { method, url: `/v1${url}`, headers: { ...auth, ...headers }, payload });
  await call('PATCH', '/planning/settings', { timezone: tz, plan_by: by });
  await call('POST', '/calendars/sync');
  return { store, app, call, written };
}

const meeting = { id: 'e1', ical_uid: 'u1', title: 'Call with Globex', start: at('10:00'), end: at('11:00'), all_day: false, busy: true, calendar_id: 'primary-id', calendar_name: 'Work', color: null, pm: false };

test('calendars are read from every Google account, with sensible defaults for which count as busy', async () => {
  const { call } = await setup();
  const listed = (await call('GET', '/calendars')).json();
  assert.deepEqual(listed.calendars.map((calendar) => [calendar.name, calendar.account_login, calendar.include_busy]), [['Work', 'rob@example.com', true], ['Holidays', 'rob@example.com', false]]);
  const off = await call('PATCH', '/calendars/1', { include_busy: false });
  assert.equal(off.json().include_busy, false);
});

test('planned events go to the calendar you chose, and only a calendar you can write to', async () => {
  const { call, written, store } = await setup([meeting]);
  const account = (await store.listCalendars())[0].account_id;
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  // Holidays is read only: refused, with nothing written.
  await call('PATCH', '/planning/settings', { target_calendar: { account_id: account, calendar_id: 'holidays' } });
  const refused = await call('POST', `/plans/${plan.id}/lock`);
  assert.equal(refused.statusCode, 409);
  assert.match(refused.json().error, /only read Holidays/);
  assert.equal(written.created.length, 0);
  await call('PATCH', '/planning/settings', { target_calendar: { account_id: account, calendar_id: 'gone' } });
  assert.match((await call('POST', `/plans/${plan.id}/lock`)).json().error, /not in your calendar list/);
  await call('PATCH', '/planning/settings', { target_calendar: { account_id: account, calendar_id: 'primary-id' } });
  assert.equal((await call('POST', `/plans/${plan.id}/lock`)).statusCode, 200);
  assert.ok(written.created.length > 0 && written.created.every((item) => item.calendarId === 'primary-id'));
});

test('a calendar you ignore is never read, and one you use again is', async () => {
  const { call } = await setup([meeting]);
  const titles = async () => (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json().days[0].events.map((event) => event.title);
  assert.deepEqual(await titles(), ['Call with Globex']);
  await call('PATCH', '/calendars/1', { include_busy: false });
  assert.deepEqual(await titles(), []);
  await call('PATCH', '/calendars/1', { include_busy: true });
  assert.deepEqual(await titles(), ['Call with Globex']);
});

test('ignoring a calendar event frees its time without touching the plan, and a re-run plans again with it', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false, instruction: 'Keep the afternoon clear' })).json();
  const event = plan.days[0].events[0];
  assert.deepEqual([event.title, event.ignored, typeof event.key], ['Call with Globex', false, 'string']);
  assert.ok(plan.days[0].free.every((slot) => slot.end_local <= `${DAY}T10:00` || slot.start_local >= `${DAY}T10:00`));

  const freed = await call('PUT', `/plans/${plan.id}/ignored`, { ignored: [event.key] });
  assert.equal(freed.statusCode, 200, freed.body);
  const after = freed.json();
  // The event is still listed, marked, and its hour is free; the blocks are as they were.
  assert.deepEqual(after.days[0].events.map((item) => [item.title, item.ignored]), [['Call with Globex', true]]);
  assert.ok(after.days[0].free.some((slot) => slot.start_local <= `${DAY}T10:00` && slot.end_local >= `${DAY}T11:00`));
  assert.deepEqual(after.blocks.map((block) => block.id), plan.blocks.map((block) => block.id));
  assert.equal((await call('GET', `/plans/${plan.id}`)).json().days[0].events[0].ignored, true);
  assert.equal((await call('PUT', `/plans/${plan.id}/ignored`, { ignored: ['nope@1'] })).statusCode, 400);

  // A block moved into the freed hour has to go when the event counts again.
  const moved = after.blocks.map((block, index) => ({ id: block.id, task_id: block.task_id, start_local: index ? block.start_local : `${DAY}T10:00`, end_local: index ? block.end_local : `${DAY}T10:30`, reason: block.reason }));
  assert.equal((await call('PATCH', `/plans/${plan.id}`, { blocks: moved })).statusCode, 200);
  const back = (await call('PUT', `/plans/${plan.id}/ignored`, { ignored: [] })).json();
  assert.equal(back.days[0].events[0].ignored, false);
  assert.equal(back.blocks.length, plan.blocks.length - 1);
  assert.ok(back.deferred.some((item) => /overlaps Call with Globex/.test(item.reason)));

  // Re-run: from scratch, same request, with what is ignored counted as free; hand edits are replaced.
  await call('PUT', `/plans/${plan.id}/ignored`, { ignored: [event.key] });
  const rerun = await call('POST', `/plans/${plan.id}/rerun`, { claude: false });
  assert.equal(rerun.statusCode, 200, rerun.body);
  assert.equal(rerun.json().instruction, 'Keep the afternoon clear');
  assert.equal(rerun.json().days[0].events[0].ignored, true);
  assert.equal(rerun.json().status, 'proposed');
  assert.ok(rerun.json().revision > back.revision);

  await call('POST', `/plans/${plan.id}/lock`);
  assert.equal((await call('PUT', `/plans/${plan.id}/ignored`, { ignored: [] })).statusCode, 409);
  assert.equal((await call('POST', `/plans/${plan.id}/rerun`)).statusCode, 409);
});

test('a re-run asks Claude again when it is on', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const again = (await call('POST', `/plans/${plan.id}/rerun`)).json();
  assert.equal(again.status, 'drafting');
  assert.equal((await call('POST', `/plans/${plan.id}/rerun`)).statusCode, 409);
});

test('a locked block keeps its time through a re-run, and the rest is planned around it', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.ok(plan.blocks.every((block) => block.pinned === false));
  const footer = plan.blocks.find((block) => block.title === 'Fix the footer');
  // Move the footer to the afternoon and lock it; a client that does not mention the lock afterwards leaves it alone.
  const send = (blocks) => call('PATCH', `/plans/${plan.id}`, { blocks });
  const moved = plan.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.id === footer.id ? `${DAY}T14:00` : block.start_local, end_local: block.id === footer.id ? `${DAY}T15:00` : block.end_local, reason: block.reason, pinned: block.id === footer.id }));
  const locked = (await send(moved)).json();
  assert.deepEqual(locked.blocks.map((block) => [block.title, block.pinned]).sort(), [['Fix the footer', true], ['Write the launch copy', false]]);
  const quiet = (await send(moved.map(({ pinned: _pinned, ...block }) => block))).json();
  assert.equal(quiet.blocks.find((block) => block.id === footer.id).pinned, true);

  const rerun = (await call('POST', `/plans/${plan.id}/rerun`, { claude: false })).json();
  const kept = rerun.blocks.find((block) => block.id === footer.id);
  assert.deepEqual([kept.title, kept.start_local, kept.end_local, kept.pinned], ['Fix the footer', `${DAY}T14:00`, `${DAY}T15:00`, true]);
  // The footer is planned once (its estimate is spent), the copy is planned around it, and no id is used twice.
  assert.equal(rerun.blocks.filter((block) => block.title === 'Fix the footer').length, 1);
  const copy = rerun.blocks.find((block) => block.title === 'Write the launch copy');
  assert.ok(copy && !copy.pinned && (copy.end_local <= `${DAY}T14:00` || copy.start_local >= `${DAY}T15:00`));
  assert.equal(new Set(rerun.blocks.map((block) => block.id)).size, rerun.blocks.length);

  // Unlocking it lets the next re-run plan it afresh.
  await send(rerun.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.start_local, end_local: block.end_local, reason: block.reason, pinned: false })));
  const fresh = (await call('POST', `/plans/${plan.id}/rerun`, { claude: false })).json();
  assert.equal(fresh.blocks.find((block) => block.title === 'Fix the footer').start_local < `${DAY}T14:00`, true);
});

test('the AI is told what is locked, and what it answers is merged with it', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const footer = plan.blocks.find((block) => block.title === 'Fix the footer');
  const pinned = plan.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.id === footer.id ? `${DAY}T14:00` : block.start_local, end_local: block.id === footer.id ? `${DAY}T15:00` : block.end_local, reason: block.reason, pinned: block.id === footer.id }));
  await call('PATCH', `/plans/${plan.id}`, { blocks: pinned });

  const drafting = (await call('POST', `/plans/${plan.id}/rerun`, { engine: 'device' })).json();
  assert.equal(drafting.status, 'drafting');
  assert.match(drafting.device_request.prompt, /Already locked in[^\n]*\n- 14:00-15:00 Fix the footer/);
  assert.doesNotMatch(drafting.device_request.prompt, /\| Fix the footer \|/);
  // The quick plan on screen already has the locked block.
  assert.equal(drafting.blocks.find((block) => block.title === 'Fix the footer').pinned, true);

  const answer = { summary: 'Copy in the morning.', blocks: [{ task_id: 2, start: `${DAY}T08:30`, end: `${DAY}T09:30`, reason: 'planned for today' }], deferred: [] };
  const done = (await call('POST', `/plans/${drafting.id}/proposal`, { output: answer })).json();
  assert.deepEqual(done.blocks.map((block) => [block.title, block.start_local, block.pinned]), [['Write the launch copy', `${DAY}T08:30`, false], ['Fix the footer', `${DAY}T14:00`, true]]);
  // An answer that lands on the locked time is cut back, never on top of it.
  await call('POST', `/plans/${plan.id}/rerun`, { engine: 'device' });
  const clash = { summary: 'x', blocks: [{ task_id: 2, start: `${DAY}T14:00`, end: `${DAY}T15:00`, reason: 'oops' }], deferred: [] };
  const settled = (await call('POST', `/plans/${plan.id}/proposal`, { output: clash })).json();
  assert.equal(settled.blocks.filter((block) => block.start_local < `${DAY}T15:00` && block.end_local > `${DAY}T14:00`).length, 1);
});

test('what the AI could not use is named by the task\'s title and time, never by its id, and what did not fit carries its title', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.ok(plan.deferred.every((item) => typeof item.title === 'string' || item.title === null));
  const drafting = (await call('POST', `/plans/${plan.id}/rerun`, { engine: 'device' })).json();
  assert.equal(drafting.status, 'drafting');
  // One good block, one on the meeting (dropped), one for a task pm never offered, one with no usable time.
  const answer = { summary: 'x', deferred: [], blocks: [
    { task_id: 2, start: `${DAY}T08:30`, end: `${DAY}T09:30`, reason: 'fine' },
    { task_id: 1, start: `${DAY}T10:15`, end: `${DAY}T10:45`, reason: 'oops' },
    { task_id: 999, start: `${DAY}T14:00`, end: `${DAY}T15:00`, reason: 'ghost' },
    { task_id: 1, start: 'soon', end: 'later', reason: 'vague' }
  ] };
  const done = (await call('POST', `/plans/${drafting.id}/proposal`, { output: answer })).json();
  assert.match(done.note, /Fix the footer at 10:15 AM was dropped: it is not inside free time/);
  assert.match(done.note, /something that is not one of the tasks pm offered/);
  assert.match(done.note, /Fix the footer was dropped: the AI gave it no usable start or end/);
  assert.doesNotMatch(done.note, /task \d|\{"/);
});

test('a day plan puts the pressing work around the meeting, with a reason for each block', async () => {
  const { call } = await setup([meeting]);
  const created = await call('POST', '/plans', { kind: 'day', date: DAY, claude: false });
  assert.equal(created.statusCode, 201);
  const plan = created.json();
  assert.deepEqual([plan.status, plan.source, plan.kind], ['proposed', 'rules', 'day']);
  assert.deepEqual(plan.blocks.map((block) => block.title), ['Fix the footer', 'Write the launch copy']);
  assert.match(plan.blocks[0].reason, /1 day overdue.*in progress/);
  // The first block is the overdue one in the first free time; nothing overlaps the 10:00 call or its 10-minute margin.
  assert.equal(plan.blocks[0].start, new Date(at('08:30')).toISOString());
  assert.ok(plan.blocks.every((block) => block.end <= new Date(at('09:50')).toISOString() || block.start >= new Date(at('11:10')).toISOString()));
  assert.deepEqual(plan.days[0].events.map((event) => event.title), ['Call with Globex']);
  assert.equal(plan.candidates.some((task) => task.title === 'Backlog thing'), false);
  // Without the agent, asking for Claude says why it did not happen.
  const noAgent = await setup([meeting], { agent: false });
  const fallback = (await noAgent.call('POST', '/plans', { kind: 'day', date: DAY })).json();
  assert.deepEqual([fallback.status, fallback.source], ['proposed', 'rules']);
  assert.match(fallback.note, /Mac helper offline/);
});

test('Claude\'s plan comes back through the agent, is checked against your free time, and replaces the rule-based one', async () => {
  const { call, store } = await setup([meeting]);
  const drafting = (await call('POST', '/plans', { kind: 'day', date: DAY })).json();
  assert.equal(drafting.status, 'drafting');
  assert.equal(drafting.blocks.length > 0, true); // the rule-based plan is already there to look at

  // The agent claims the job and finds the whole request for Claude in it.
  const claim = (await call('POST', '/launches/claim', { host: 'mac' })).json();
  assert.equal(claim.launch.action, 'plan');
  assert.match(claim.plan.prompt, /Call with Globex/);
  assert.match(claim.plan.prompt, /- 1 \| Fix the footer/);
  assert.equal(claim.plan.schema.required.includes('blocks'), true);
  assert.equal(claim.plan.model, null);

  const answer = {
    summary: 'Footer first, then copy after the call.',
    blocks: [
      { task_id: 1, start: `${DAY}T08:30`, end: `${DAY}T09:30`, reason: 'overdue and already started' },
      { task_id: 2, start: `${DAY}T10:15`, end: `${DAY}T11:15`, reason: 'you planned it for today' }, // on top of the call: dropped
      { task_id: 2, start: `${DAY}T13:00`, end: `${DAY}T14:00`, reason: 'planned for today' },
      { task_id: 77, start: `${DAY}T15:00`, end: `${DAY}T15:30`, reason: 'invented' }
    ],
    deferred: []
  };
  const done = (await call('POST', `/plans/${drafting.id}/proposal`, { output: answer })).json();
  assert.deepEqual([done.status, done.source, done.summary], ['proposed', 'claude', 'Footer first, then copy after the call.']);
  assert.deepEqual(done.blocks.map((block) => [block.title, block.start.slice(11, 16)]), [['Fix the footer', '13:30'], ['Write the launch copy', '18:00']]);
  assert.match(done.note, /adjusted/);
  assert.equal(store.plans[0].request, null);

  // A failure from the agent leaves the rule-based plan with an explanation.
  const second = (await call('POST', '/plans', { kind: 'day', date: DAY })).json();
  const failed = (await call('POST', `/plans/${second.id}/proposal`, { error: 'not logged in' })).json();
  assert.deepEqual([failed.status, failed.source], ['proposed', 'rules']);
  assert.match(failed.note, /not logged in/);
});

test('editing checks the new blocks against your free time, and a task can be added to the plan', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const moved = plan.blocks.map((block, index) => (index === 0 ? { ...block, start: new Date(at('13:00')).toISOString(), end: new Date(at('14:00')).toISOString() } : block));
  const saved = await call('PATCH', `/plans/${plan.id}`, { blocks: moved });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().blocks.find((block) => block.title === 'Fix the footer').start, new Date(at('13:00')).toISOString());
  // Where a block goes is yours to say: on top of the call, or after working hours, it is saved (the screen warns).
  const onCall = moved.map((block, index) => (index === 0 ? { ...block, start: new Date(at('10:15')).toISOString(), end: new Date(at('10:45')).toISOString() } : block));
  assert.equal((await call('PATCH', `/plans/${plan.id}`, { blocks: onCall })).statusCode, 200);
  // Ignoring or counting some other event does not push a block you put over a meeting out of the plan.
  const keptOnCall = (await call('PUT', `/plans/${plan.id}/ignored`, { ignored: [] })).json();
  assert.equal(keptOnCall.blocks.find((block) => block.title === 'Fix the footer')?.start_local, `${DAY}T10:15`);
  const late = moved.map((block, index) => (index === 0 ? { ...block, start: new Date(at('18:00')).toISOString(), end: new Date(at('19:00')).toISOString() } : block));
  assert.equal((await call('PATCH', `/plans/${plan.id}`, { blocks: late })).statusCode, 200);
  // Nor does it matter that another block is there (the two are drawn side by side), but it has to be on a day the plan covers.
  const clash = moved.map((block, index) => (index === 0 ? { ...block, start: new Date(at('11:10')).toISOString(), end: new Date(at('12:00')).toISOString() } : block));
  const stacked = await call('PATCH', `/plans/${plan.id}`, { blocks: clash });
  assert.equal(stacked.statusCode, 200);
  assert.equal(stacked.json().blocks.filter((block) => block.start_local < `${DAY}T12:00` && block.end_local > `${DAY}T11:10`).length, 2);
  const otherDay = moved.map((block, index) => (index === 0 ? { ...block, start: new Date(at('09:00', '2030-06-13')).toISOString(), end: new Date(at('10:00', '2030-06-13')).toISOString() } : block));
  assert.match((await call('PATCH', `/plans/${plan.id}`, { blocks: otherDay })).json().error, /is not on a day this plan covers/);
  await call('PATCH', `/plans/${plan.id}`, { blocks: moved });
  // Adding the backlog task puts it in free time that is left.
  const added = await call('POST', `/plans/${plan.id}/tasks`, { task_id: 3, minutes: 30 });
  assert.equal(added.statusCode, 200);
  const backlog = added.json().blocks.find((block) => block.title === 'Backlog thing');
  assert.equal(backlog.minutes, 30);
  assert.equal(added.json().blocks.length, 3);
});

test('locking writes one event per block to your main calendar (never a new one); locking again updates them and removes the ones you dropped; unlocking clears them', async () => {
  const { call, written, store } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const locked = await call('POST', `/plans/${plan.id}/lock`);
  assert.equal(locked.statusCode, 200);
  assert.equal(locked.json().status, 'locked');
  // No calendar was chosen, so the main one is used; pm makes no calendar of its own and remembers nothing.
  assert.deepEqual(written.created.map((item) => [item.calendarId, item.body.summary]), [['primary-id', 'Fix the footer'], ['primary-id', 'Write the launch copy']]);
  const body = written.created[0].body;
  assert.deepEqual(body.extendedProperties.private, { pm: '1', pm_plan: String(plan.id), pm_block: plan.blocks[0].id, pm_task: '1' });
  assert.equal(body.start.timeZone, tz);
  assert.match(body.description, /Acme Co, Site\nWhy now: 1 day overdue/);
  // It ends with a blank line and when pm added the event, with its time zone.
  assert.match(body.description, /\n\nAdded by pm on \w{3}, \w{3} \d{1,2} @ \d{1,2}:\d{2}\s[AP]M [^\n]+$/);
  assert.equal((await call('GET', '/planning/settings')).json().target_calendar, null);
  // The tasks remember what was planned: a day, and a length where there was none.
  const copy = await store.getTask(2);
  assert.deepEqual([copy.planned_for, copy.estimate_minutes], [DAY, 50]); // no estimate: it took the 50-minute gap it was planned in

  // Drop one block and move the other; lock again.
  const kept = { ...plan.blocks[0], start: new Date(at('13:00')).toISOString(), end: new Date(at('14:00')).toISOString() };
  const edited = (await call('PATCH', `/plans/${plan.id}`, { blocks: [kept] })).json();
  assert.equal(edited.status, 'proposed'); // edited since it was locked
  await call('POST', `/plans/${plan.id}/lock`);
  assert.equal(written.patched.length, 1);
  assert.deepEqual(written.removed.map((item) => item.id), ['ev2']);
  assert.equal(written.created.length, 2);

  const unlocked = (await call('POST', `/plans/${plan.id}/unlock`)).json();
  assert.deepEqual([unlocked.status, unlocked.blocks.every((block) => !block.on_calendar)], ['proposed', true]);
  assert.deepEqual(written.removed.map((item) => item.id), ['ev2', 'ev1']);
});

test('a new locked plan for the same day replaces the old one, and pm\'s own events never count as busy', async () => {
  const mine = { id: 'ev9', ical_uid: 'u9', title: 'Fix the footer', start: at('08:30'), end: at('09:30'), all_day: false, busy: false, calendar_id: 'primary-id', pm: true };
  const { call, written } = await setup([meeting, mine]);
  const first = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(first.blocks[0].start, new Date(at('08:30')).toISOString()); // its own earlier event did not block it
  await call('POST', `/plans/${first.id}/lock`);
  const second = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  await call('POST', `/plans/${second.id}/lock`);
  const plans = (await call('GET', `/plans?date=${DAY}`)).json();
  assert.deepEqual(plans.map((item) => [item.id, item.status]).sort(), [[first.id, 'discarded'], [second.id, 'locked']].sort());
  assert.equal(written.removed.length, 2); // the first plan's two events came off when the second went on
});

test('a week plan covers the working days left, and planning needs somewhere to write', async () => {
  const { call } = await setup([meeting]);
  const week = (await call('POST', '/plans', { kind: 'week', date: DAY, claude: false })).json();
  assert.equal(week.kind, 'week');
  assert.equal(week.start_date >= '2030-06-10', true);
  assert.deepEqual(week.days.map((day) => day.day).filter((day) => ['2030-06-15', '2030-06-16'].includes(day)), []); // no weekend
  assert.equal((await call('POST', '/plans', { kind: 'month' })).statusCode, 400);
  assert.equal((await call('POST', '/plans', { kind: 'day', date: 'soon' })).statusCode, 400);
  // With no Google account connected there is nowhere to lock to.
  const lonely = await setup([meeting]);
  lonely.store.accounts.length = 0;
  const plan = (await lonely.call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal((await lonely.call('POST', `/plans/${plan.id}/lock`)).statusCode, 409);
});

test('hand edits can be sent as the local times the screen shows', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const edited = plan.blocks.map((block, index) => (index === 0 ? { id: block.id, task_id: block.task_id, start_local: `${DAY}T14:00`, end_local: `${DAY}T14:45`, reason: 'moved' } : { id: block.id, task_id: block.task_id, start_local: block.start_local, end_local: block.end_local }));
  const saved = await call('PATCH', `/plans/${plan.id}`, { blocks: edited });
  assert.equal(saved.statusCode, 200);
  const moved = saved.json().blocks.find((block) => block.task_id === plan.blocks[0].task_id);
  assert.deepEqual([moved.start_local, moved.end_local, moved.minutes], [`${DAY}T14:00`, `${DAY}T14:45`, 45]);
  assert.equal(moved.start, new Date(at('14:00')).toISOString());
});

test('unbooking a plan locks every block, so editing and booking it again keeps them through a re-run', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.ok(plan.blocks.every((block) => block.pinned === false));
  const booked = (await call('POST', `/plans/${plan.id}/lock`)).json();
  // Booked blocks are on the calendar; editing one (the plan goes back to a proposal) leaves it locked too.
  const edited = (await call('PATCH', `/plans/${plan.id}`, { blocks: booked.blocks.map(({ id, task_id: taskId, start_local: start, end_local: end }) => ({ id, task_id: taskId, start_local: start, end_local: end })) })).json();
  assert.ok(edited.blocks.every((block) => block.pinned === true));
  await call('POST', `/plans/${plan.id}/lock`);
  const unbooked = (await call('POST', `/plans/${plan.id}/unlock`)).json();
  assert.deepEqual([unbooked.status, unbooked.blocks.length, unbooked.blocks.every((block) => block.pinned === true)], ['proposed', 2, true]);
  const rerun = (await call('POST', `/plans/${plan.id}/rerun`, { claude: false })).json();
  assert.deepEqual(rerun.blocks.map((block) => [block.id, block.start_local, block.pinned]), unbooked.blocks.map((block) => [block.id, block.start_local, true]));
  // Unlocking one is still up to you.
  const [first, ...rest] = unbooked.blocks;
  const freed = (await call('PATCH', `/plans/${plan.id}`, { blocks: [{ ...first, pinned: false }, ...rest] })).json();
  assert.deepEqual(freed.blocks.map((block) => block.pinned), [false, true]);
});

test('while the AI re-plans, the locked blocks are in the plan it returns, with the rule-based ones beside them', async () => {
  const { call } = await setup([meeting]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const footer = plan.blocks.find((block) => block.title === 'Fix the footer');
  await call('PATCH', `/plans/${plan.id}`, { blocks: plan.blocks.map((block) => ({ id: block.id, task_id: block.task_id, start_local: block.start_local, end_local: block.end_local, pinned: block.id === footer.id })) });
  const drafting = (await call('POST', `/plans/${plan.id}/rerun`)).json();
  assert.equal(drafting.status, 'drafting');
  assert.deepEqual(drafting.blocks.filter((block) => block.pinned).map((block) => block.id), [footer.id]);
});

test('a project that did not rank can be added to a plan by project, once', async () => {
  const { call, store } = await setup([meeting], { by: 'project' });
  const other = await store.createClient({ slug: 'blue', name: 'Globex' });
  const project = await store.createProject({ client_id: other.id, slug: 'app', name: 'App' });
  const base = { source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open', client_id: other.id };
  // Nothing about these says "today": the backlog does not rank, so the plan never weighed them.
  await store.upsertTask({ ...base, project_id: project.id, external_id: 'B-1', title: 'Ship the app', estimate_minutes: 45 });
  await store.upsertTask({ ...base, project_id: project.id, external_id: 'B-2', title: 'Write the docs' });
  await store.upsertTask({ ...base, project_id: null, external_id: 'B-3', title: 'Invoice them' });
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(plan.blocks.some((block) => block.title.startsWith('Globex')), false);
  assert.deepEqual(plan.candidates.map((item) => item.title).sort(), ['Acme Co - Site']);
  // Offered: every active client and project that has no block, ranked or not.
  assert.deepEqual(plan.projects.map((item) => [item.title, item.open]), [['Acme Co', 0], ['Globex', 1], ['Globex - App', 2]]);

  const added = await call('POST', `/plans/${plan.id}/tasks`, { project_id: project.id });
  assert.equal(added.statusCode, 200);
  const block = added.json().blocks.find((item) => item.title === 'Globex - App');
  assert.deepEqual(block.tasks.map((task) => task.title).sort(), ['Ship the app', 'Write the docs']);
  assert.deepEqual(added.json().projects.map((item) => item.title), ['Acme Co', 'Globex']);
  assert.equal((await call('POST', `/plans/${plan.id}/tasks`, { project_id: project.id })).statusCode, 409);
  assert.equal((await call('POST', `/plans/${plan.id}/tasks`, { project_id: 999 })).statusCode, 400);
  // Work with no project is added under its client.
  const bare = await call('POST', `/plans/${plan.id}/tasks`, { client_id: other.id });
  assert.deepEqual([...new Set(bare.json().blocks.map((item) => item.title))].sort(), ['Acme Co - Site', 'Globex', 'Globex - App']);
  assert.deepEqual(bare.json().projects.map((item) => item.title), ['Acme Co']);

  // A plan by task takes a project too: time on its name, with no task behind it.
  const byTask = (await call('POST', '/plans', { kind: 'day', date: DAY, by: 'task', claude: false })).json();
  const onName = (await call('POST', `/plans/${byTask.id}/tasks`, { project_id: project.id })).json();
  assert.equal(onName.blocks.find((item) => item.title === 'Globex - App').task_id, null);
});

test('a client with nothing to do can be added, stays through a save and a re-run, and goes on the calendar', async () => {
  const { call, store, written } = await setup([meeting], { by: 'project' });
  await store.createClient({ slug: 'idle', name: 'Initech' });
  const paused = await store.createClient({ slug: 'off', name: 'Paused Co' });
  Object.assign(store.clients.find((item) => item.id === paused.id), { status: 'paused' });
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(plan.projects.some((item) => item.title === 'Paused Co'), false);
  const idle = plan.projects.find((item) => item.title === 'Initech');
  const added = (await call('POST', `/plans/${plan.id}/tasks`, { client_id: idle.client_id })).json();
  const block = added.blocks.find((item) => item.title === 'Initech');
  assert.deepEqual([block.task_id, block.client, block.tasks], [null, 'Initech', []]);
  const saved = await call('PATCH', `/plans/${plan.id}`, { blocks: added.blocks });
  assert.equal(saved.statusCode, 200, saved.body);
  const again = (await call('POST', `/plans/${plan.id}/rerun`, { claude: false })).json();
  assert.ok(again.blocks.some((item) => item.title === 'Initech'));
  assert.equal((await call('POST', `/plans/${plan.id}/lock`)).statusCode, 200);
  assert.ok(written.created.some((item) => item.body.summary.endsWith('Initech')));
});

test('adding by hand works when the day is full: it goes after working hours', async () => {
  const full = { ...meeting, start: at('08:00'), end: at('17:00') };
  const { call, store } = await setup([full], { by: 'project' });
  const client = await store.createClient({ slug: 'idle', name: 'Initech' });
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const added = (await call('POST', `/plans/${plan.id}/tasks`, { client_id: client.id })).json();
  assert.deepEqual(added.blocks.map((item) => [item.title, item.start_local]), [['Initech', `${DAY}T17:00`]]);
});

test('asking the AI to change a plan changes only what it names, and adds what was asked for even with no room', async () => {
  const { call, store } = await setup([meeting], { by: 'project' });
  const client = await store.createClient({ slug: 'idle', name: 'Initech' });
  await store.createProject({ client_id: client.id, slug: 'xyz', name: 'XYZ' });
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  const before = plan.blocks.map((block) => [block.id, block.title, block.start_local, block.end_local]);

  const revising = (await call('POST', `/plans/${plan.id}/revise`, { instruction: 'Add XYZ' })).json();
  assert.equal(revising.revising, true);
  assert.deepEqual(revising.blocks.map((block) => [block.id, block.title, block.start_local, block.end_local]), before);
  const { request } = store.plans[0];
  assert.match(request.prompt, /## The plan as it is/);
  const id = Number(request.prompt.match(/- (-\d+) \| Initech - XYZ/)[1]);

  // Its time clashes with the meeting, so it goes in free time instead of being dropped.
  const output = { summary: 'Added XYZ.', changes: [{ action: 'add', task_id: id, start: `${DAY}T10:00`, end: `${DAY}T10:30` }] };
  const done = (await call('POST', `/plans/${plan.id}/proposal`, { output })).json();
  assert.deepEqual([done.status, done.source, done.summary, done.revising], ['proposed', 'claude', 'Added XYZ.', false]);
  assert.deepEqual(done.blocks.filter((block) => block.title !== 'Initech - XYZ').map((block) => [block.id, block.title, block.start_local, block.end_local]), before);
  assert.equal(done.blocks.filter((block) => block.title === 'Initech - XYZ').length, 1);

  // A locked block stays whatever the AI says, and a failed answer leaves the plan alone.
  const [first] = done.blocks;
  await call('PATCH', `/plans/${plan.id}`, { blocks: done.blocks.map((block) => ({ ...block, pinned: block.id === first.id })) });
  await call('POST', `/plans/${plan.id}/revise`, { instruction: 'Drop the first' });
  const kept = (await call('POST', `/plans/${plan.id}/proposal`, { output: { summary: 'x', changes: [{ action: 'remove', block: first.id }] } })).json();
  assert.equal(kept.blocks.length, done.blocks.length);
  assert.match(kept.note, /is locked/);
  await call('POST', `/plans/${plan.id}/revise`, { instruction: 'Again' });
  const failed = (await call('POST', `/plans/${plan.id}/proposal`, { error: 'nope' })).json();
  assert.equal(failed.blocks.length, done.blocks.length);
  assert.match(failed.note, /unchanged/);
});

test('planning is by project unless you say otherwise: blocks are called "Client - project" and carry their tasks to the calendar', async () => {
  const { call, store, written } = await setup([meeting], { by: 'project' });
  // A second project, and a task with no project (grouped under its client).
  const other = await store.createClient({ slug: 'blue', name: 'Globex' });
  const project = await store.createProject({ client_id: other.id, slug: 'app', name: 'App' });
  const base = { source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue', state: 'open', planned_for: DAY };
  await store.upsertTask({ ...base, client_id: other.id, project_id: project.id, external_id: 'B-1', title: 'Ship the app' });
  await store.upsertTask({ ...base, client_id: other.id, project_id: null, external_id: 'B-2', title: 'Invoice them' });

  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(plan.by, 'project');
  const titles = plan.blocks.map((block) => block.title);
  assert.ok(titles.includes('Acme Co - Site') && titles.includes('Globex - App') && titles.includes('Globex'), titles.join(', '));
  const acme = plan.blocks.find((block) => block.title === 'Acme Co - Site');
  assert.deepEqual(acme.tasks.map((task) => task.title).sort(), ['Fix the footer', 'Write the launch copy']);
  assert.equal(plan.blocks.some((block) => block.title === 'Fix the footer'), false);

  assert.equal((await call('PATCH', '/planning/settings', { app_url: 'ftp://nope' })).statusCode, 400);
  await call('PATCH', '/planning/settings', { app_url: 'https://pm.example.ts.net:8443/' });
  const locked = await call('POST', `/plans/${plan.id}/lock`);
  assert.equal(locked.statusCode, 200);
  const event = written.created.find((item) => item.body.summary === 'Acme Co - Site');
  assert.ok(event, written.created.map((item) => item.body.summary).join(', '));
  // Planned by project, the description is only a link to the project in pm, not a list of its tasks.
  assert.match(event.body.description, /^App: <a href="seferpm:\/\/project\/acme\/site">seferpm:\/\/project\/acme\/site<\/a><br>Web: <a href="https:\/\/pm\.example\.ts\.net:8443\/projects\/1">https:\/\/pm\.example\.ts\.net:8443\/projects\/1<\/a><br><br>Added by pm on \w{3}, \w{3} \d{1,2} @ \d{1,2}:\d{2}\s[AP]M [^<\n]+$/);
  // Every task in a project block now has its day; no estimate is invented for a task from a block of several.
  assert.equal((await store.getTask(2)).planned_for, DAY);
  assert.equal((await store.getTask(2)).estimate_minutes ?? null, null);

  // The plan can still be made by task for a single request.
  const byTask = (await call('POST', '/plans', { kind: 'day', date: DAY, by: 'task', claude: false })).json();
  assert.equal(byTask.by, 'task');
  assert.ok(byTask.blocks.some((block) => block.title === 'Fix the footer'));
  assert.equal((await call('POST', '/plans', { kind: 'day', date: DAY, by: 'nonsense' })).statusCode, 400);
});

test('claude is asked about projects, and its answer is checked like any other', async () => {
  const { call } = await setup([meeting], { by: 'project' });
  const drafting = (await call('POST', '/plans', { kind: 'day', date: DAY })).json();
  const claim = (await call('POST', '/launches/claim', { host: 'mac' })).json();
  assert.match(claim.plan.prompt, /## Projects/);
  assert.match(claim.plan.prompt, /- 1 \| Acme Co - Site \|.*tasks: Fix the footer; Write the launch copy/);
  assert.match(claim.plan.system, /each line is one client project/);
  const settled = (await call('POST', `/plans/${drafting.id}/proposal`, { output: { summary: 'ok', deferred: [], blocks: [{ task_id: 1, start: '2030-06-12T11:15', end: '2030-06-12T11:55', reason: 'overdue' }] } })).json();
  assert.equal(settled.source, 'claude');
  assert.deepEqual(settled.blocks.map((block) => [block.title, block.tasks.length]), [['Acme Co - Site', 2]]);
});

test('events marked free show on the plan but are not booked time, so work can go over them', async () => {
  const freeEvent = { ...meeting, id: 'e2', ical_uid: 'u2', title: 'Focus time', start: at('08:30'), end: at('10:30'), busy: false, free: true };
  const { call } = await setup([freeEvent]);
  const plan = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.deepEqual(plan.days[0].events.map((event) => [event.title, event.busy, event.free]), [['Focus time', false, true]]);
  // The first free slot starts when the day does, straight through the free event.
  assert.equal(plan.days[0].free[0].start_local, `${DAY}T08:30`);
  assert.ok(plan.blocks.some((block) => block.start_local < `${DAY}T10:30`), 'work is planned over the free event');
  // The AI is told it may book over it.
  await call('POST', '/launches/claim', { host: 'mac' });
  const asked = (await call('POST', '/plans', { kind: 'day', date: DAY })).json();
  assert.equal(asked.status, 'drafting');
  const claim = (await call('POST', '/launches/claim', { host: 'mac' })).json();
  assert.match(claim.plan.prompt, /work may be booked over these\):\n- 08:30-10:30 Focus time/);
});

test('lunch: 30 minutes are kept clear at noon unless an event named lunch is already there', async () => {
  const bare = await setup();
  const plan = (await bare.call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.deepEqual([plan.days[0].lunch.start_local, plan.days[0].lunch.end_local], [`${DAY}T12:00`, `${DAY}T12:30`]);
  assert.ok(plan.days[0].free.every((slot) => slot.end_local <= `${DAY}T12:00` || slot.start_local >= `${DAY}T12:30`));
  assert.ok(plan.blocks.every((block) => block.end_local <= `${DAY}T12:00` || block.start_local >= `${DAY}T12:30`));
  assert.match(plan.rules.find((rule) => rule.id === 'lunch').text, /30 minutes are kept for lunch between 10 AM and 2 PM/);

  // Lunch on the calendar (even marked free) means the day keeps nothing extra clear.
  const lunchEvent = { ...meeting, id: 'e3', ical_uid: 'u3', title: 'Lunch with Sam', start: at('13:00'), end: at('14:00'), busy: false, free: true };
  const withLunch = await setup([lunchEvent]);
  assert.equal((await withLunch.call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json().days[0].lunch, null);
  // One outside 10 to 2 does not count.
  const late = await setup([{ ...lunchEvent, start: at('14:30'), end: at('15:00') }]);
  assert.ok((await late.call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json().days[0].lunch);

  // It can be turned off.
  await bare.call('PATCH', '/planning/settings', { lunch_minutes: 0 });
  const off = (await bare.call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  assert.equal(off.days[0].lunch, null);
  assert.match(off.rules.find((rule) => rule.id === 'lunch').text, /No time is kept clear for lunch/);
});

test('the rules in force are listed with the settings and with each plan', async () => {
  const { call } = await setup();
  const settings = (await call('GET', '/planning/settings')).json();
  assert.deepEqual(settings.rules.map((rule) => rule.id), ['hours', 'meetings', 'free', 'lunch', 'blocks', 'rank', 'due', 'plan_by', 'valid', 'ai', 'booking']);
  assert.match(settings.rules[0].text, /Mon to Fri, from 8:30 AM to 4:30 PM/);
  const british = (await call('GET', '/planning/settings', undefined, { 'accept-language': 'en-GB' })).json();
  assert.match(british.rules[0].text, /from 8:30 to 16:30/);
  const changed = (await call('PATCH', '/planning/settings', { breaks: [{ label: 'School run', start: '15:00', end: '15:30' }], buffer_minutes: 5 })).json();
  assert.match(changed.rules.find((rule) => rule.id === 'breaks').text, /School run 3 PM to 3:30 PM/);
  assert.match(changed.rules.find((rule) => rule.id === 'meetings').text, /plus 5 minutes around them/);
});

test('the wrap-up lists what is still open from the day, and carrying it over only moves the day pm keeps', async () => {
  const { call, store, written } = await setup();
  const tasks = (await store.listTasks({ state: 'all' }));
  const id = (title) => tasks.find((task) => task.title === title).id;
  const wrap = (await call('GET', `/wrapup?day=${DAY}`)).json();
  // A-1 was due the day before (earlier), A-2 is planned for the day; the unscheduled backlog is not listed.
  assert.deepEqual(wrap.unfinished.map((task) => [task.title, task.reason]), [['Fix the footer', 'earlier'], ['Write the launch copy', 'planned']]);
  assert.equal(wrap.day, DAY);
  assert.equal(wrap.next_day, '2030-06-13');
  assert.match(wrap.markdown, /# Wrap-up: Wed, Jun 12\n\n0 done, 2 still open\./);
  assert.match(wrap.markdown, /Still open, next: Thu, Jun 13/);

  assert.equal((await call('GET', '/wrapup?day=nonsense')).statusCode, 400);
  assert.equal((await call('POST', '/wrapup/carry', { task_ids: [] })).statusCode, 400);
  assert.equal((await call('POST', '/wrapup/carry', { task_ids: [id('Backlog thing')], to: '2020-01-01' })).statusCode, 409);

  const carried = (await call('POST', '/wrapup/carry', { task_ids: [id('Write the launch copy'), id('Write the launch copy'), 9999], to: '2030-06-13' })).json();
  assert.deepEqual(carried, { to: '2030-06-13', moved: 1 });
  assert.equal((await store.getTask(id('Write the launch copy'))).planned_for, '2030-06-13');
  // Nothing was written to the calendar.
  assert.deepEqual([written.created.length, written.patched.length, written.removed.length], [0, 0, 0]);
  const after = (await call('GET', `/wrapup?day=${DAY}`)).json();
  assert.deepEqual(after.unfinished.map((task) => task.title), ['Fix the footer']);
});

test('the wrap-up leaves out waiting tasks: they are with someone else until their follow-up day', async () => {
  const { call, store } = await setup();
  const footer = (await store.listTasks({ state: 'all' })).find((task) => task.title === 'Fix the footer');
  await store.updateTask(footer.id, { hold: 'waiting', hold_status: footer.status, hold_note: 'Dana', follow_up_on: '2030-06-20' });
  const wrap = (await call('GET', `/wrapup?day=${DAY}`)).json();
  assert.deepEqual(wrap.unfinished.map((task) => task.title), ['Write the launch copy']);
});

test('event links point at a public address, never localhost, when one is known', () => {
  const env = { PUBLIC_APP_URL: 'https://pm.example.com/', PM_WEB_URLS: 'https://other.example.com' };
  assert.equal(appBase({ app_url: 'https://mine.example.com' }, 'https://x.example.com', env), 'https://mine.example.com');
  // Booked from the local stack, or from an app that sends no address: the real domain.
  assert.equal(appBase({ app_url: '' }, 'http://localhost:9102', env), 'https://pm.example.com');
  assert.equal(appBase({ app_url: '' }, undefined, env), 'https://pm.example.com');
  assert.equal(appBase({ app_url: '' }, 'https://x.example.com', env), 'https://x.example.com');
  assert.equal(appBase({ app_url: '' }, 'http://localhost:9102', { PUBLIC_APP_URL: 'https://pm.localhost', PM_WEB_URLS: 'https://other.example.com' }), 'https://other.example.com');
  // Nothing public known: the address in use, else the local stack.
  assert.equal(appBase({ app_url: '' }, 'http://localhost:9102', {}), 'http://localhost:9102');
  assert.equal(appBase({ app_url: '' }, undefined, {}), 'http://localhost:9102');
});
