// SDC-105: planning ahead on a schedule: the next working day or next week is planned at the time and on the days a person chose, a plan
// made that way before is adjusted (never replaced) with what changed noted, and the person is told when it is ready. A plan the person
// made themselves is left alone, and its days are skipped (SDC-302).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import * as realGoogle from '../src/google.js';
import { adjustPlan, clearEventCache } from '../src/planning/service.js';
import { dueRuns, nextWorkingDay } from '../src/planning/auto.js';
import { normalizePlanning } from '../src/planning/settings.js';
import { wanted } from '../src/notifications/deliver.js';
import { instantAt, toMinutes } from '../src/planning/time.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const tz = 'America/Chicago';
const DAY = '2030-06-12'; // a Wednesday
const EVE = '2030-06-11'; // the Tuesday before it
const at = (time, day = DAY) => instantAt(day, toMinutes(time), tz).getTime();
const oauth = { github: {}, clickup: {}, linear: {}, google: { clientId: 'g', clientSecret: 's', redirectUri: 'http://localhost:9102/connect/google/callback' }, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
const agentAuth = { authorization: 'Bearer t' };

async function setup({ agent = false, ai = false } = {}) {
  clearEventCache();
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Co' });
  await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  const base = { client_id: client.id, project_id: 1, source: 'linear', scope: 's', seen_at: 'z', status: 'x', kind: 'issue' };
  await store.upsertTask({ ...base, external_id: 'A-1', title: 'Fix the footer', state: 'active', due_date: EVE, estimate_minutes: 60 });
  await store.upsertTask({ ...base, external_id: 'A-2', title: 'Write the launch copy', state: 'open', planned_for: DAY, estimate_minutes: 60 });
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'rob@example.com', token_encrypted: encryptToken('tok', key), refresh_token_encrypted: encryptToken('ref', key), token_expires_at: '2099-01-01 00:00:00' });
  store.users.push({ id: 1, email: 'me@example.test', encrypted_password: 'x', otp_required_for_login: false });
  await store.createApiKey(1, { label: 'test', key: 'user-key-1' });
  const events = [];
  const written = { created: [], removed: [] };
  const google = {
    ...realGoogle,
    listCalendarList: async () => [{ google_id: 'work', name: 'Work', color: '#0b8043', access_role: 'owner', is_primary: true, include_busy: true }],
    listEvents: async (token, calendar) => events.filter((item) => item.calendar_id === calendar.google_id),
    insertEvent: async (token, calendarId, body) => { const id = `ev${written.created.length + 1}`; written.created.push({ id, calendarId, body }); return { id }; },
    patchEvent: async (token, calendarId, id) => ({ id }),
    removeEvent: async (token, calendarId, id) => { written.removed.push(id); }
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, google });
  if (agent) await inject(app, { method: 'POST', url: '/v1/launches/claim', headers: agentAuth, payload: { host: 'mac' } });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: { authorization: 'Bearer user-key-1' }, payload });
  await call('PATCH', '/planning/settings', { timezone: tz, plan_by: 'task', use_claude: ai, auto_day: true, auto_day_days: [0, 1, 2, 3, 4], auto_day_time: '17:00' });
  await call('POST', '/calendars/sync');
  const meeting = (title, from, to) => { events.push({ id: `m${events.length}`, ical_uid: `m${events.length}`, title, start: from, end: to, all_day: false, busy: true, calendar_id: 'work', calendar_name: 'Work', color: null, pm: false }); clearEventCache(); };
  const tick = (now) => { clearEventCache(); return app.autoPlanner.tick({ now }); };
  const told = () => store.notifications.filter((item) => item.kind === 'plan');
  return { store, app, call, tick, told, meeting, written, client, base };
}

test('the settings keep their defaults, and refuse what cannot work', () => {
  const settings = normalizePlanning({});
  assert.deepEqual([settings.auto_day, settings.auto_day_days, settings.auto_day_time, settings.auto_week, settings.auto_week_day, settings.auto_week_time], [false, [0, 1, 2, 3, 4], '17:00', false, 5, '15:00']);
  assert.equal(normalizePlanning({ auto_day_time: '5:30pm', auto_week_day: '1' }).auto_day_time, '17:30');
  assert.throws(() => normalizePlanning({ auto_day: true, auto_day_days: [] }), /at least one day/);
  assert.throws(() => normalizePlanning({ auto_day_time: 'later' }), /needs a time/);
  assert.throws(() => normalizePlanning({ auto_week_day: 7 }), /day of the week/);
  // A person who switched it off keeps the days they chose without having to pick one.
  assert.doesNotThrow(() => normalizePlanning({ auto_day: false, auto_day_days: [] }));
});

test('a run is due on the days and from the time chosen, for six hours, and plans the next working day', () => {
  const settings = normalizePlanning({ timezone: tz, auto_day: true, auto_day_days: [4, 5], auto_day_time: '17:00', auto_week: true, auto_week_day: 5, auto_week_time: '15:00' });
  const thursday = (time) => at(time, '2030-06-13');
  const friday = (time) => at(time, '2030-06-14');
  assert.deepEqual(dueRuns(settings, thursday('16:59')), []);
  assert.deepEqual(dueRuns(settings, thursday('17:00')), [{ kind: 'day', run_day: '2030-06-13', date: '2030-06-14' }]);
  assert.deepEqual(dueRuns(settings, thursday('22:59')).length, 1);
  assert.deepEqual(dueRuns(settings, thursday('23:01')), []);
  // Friday evening plans Monday, since Saturday and Sunday are not working days; and next week is the one from the next Monday.
  assert.deepEqual(dueRuns(settings, friday('17:00')), [{ kind: 'day', run_day: '2030-06-14', date: '2030-06-17' }, { kind: 'week', run_day: '2030-06-14', date: '2030-06-17' }]);
  assert.deepEqual(dueRuns(settings, at('17:00', '2030-06-12')), []);
  // On a Sunday "next week" starts tomorrow.
  const sunday = normalizePlanning({ timezone: tz, auto_week: true, auto_week_day: 0, auto_week_time: '9:00' });
  assert.deepEqual(dueRuns(sunday, at('9:30', '2030-06-16')), [{ kind: 'week', run_day: '2030-06-16', date: '2030-06-17' }]);
  assert.equal(nextWorkingDay('2030-06-14', [1, 2, 3, 4, 5]), '2030-06-17');
  assert.equal(nextWorkingDay('2030-06-14', []), null);
  assert.deepEqual(dueRuns(normalizePlanning({ timezone: tz }), thursday('17:30')), []);
});

test('a plan for the next day is made once, as a proposal, and the person is told it is ready', async () => {
  const { call, tick, told, store } = await setup();
  assert.equal(await tick(at('16:00', EVE)), 0); // not yet
  assert.equal(told().length, 0);
  assert.equal(await tick(at('17:05', EVE)), 1);
  const [plan] = store.plans;
  assert.deepEqual([plan.kind, plan.start_date, plan.status, plan.origin, plan.user_id], ['day', DAY, 'proposed', 'auto', 1]);
  assert.deepEqual(plan.blocks.map((block) => block.title), ['Fix the footer', 'Write the launch copy']);
  assert.equal(told().length, 1);
  assert.equal(told()[0].user_id, 1);
  assert.match(told()[0].title, /^Plan for Wed, Jun 12 is ready$/);
  assert.match(told()[0].body, /2 blocks/);
  assert.equal(told()[0].url, `/plan?kind=day&date=${DAY}`);
  // The same run is not made twice, however many times it is looked at.
  assert.equal(await tick(at('17:10', EVE)), 0);
  assert.equal(store.plans.length, 1);
  // The plan says where it came from.
  assert.equal((await call('GET', `/plans/${plan.id}`)).json().origin, 'auto');
  assert.equal((await call('GET', `/plans?date=${DAY}&kind=day`)).json()[0].origin, 'auto');
});

test('a plan made ahead earlier is adjusted, not replaced, and what changed is noted on it and in the notification', async () => {
  const { call, tick, told, store, meeting, base, written } = await setup();
  const made = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  store.plans[0].origin = 'auto';
  assert.equal((await call('POST', `/plans/${made.id}/lock`)).json().status, 'locked');
  const [footer, copy] = store.plans[0].blocks;
  assert.deepEqual([footer.title, copy.title], ['Fix the footer', 'Write the launch copy']);

  // Since then: a meeting took the launch copy's hour, the footer was finished, and a new task was planned for the day.
  meeting('Call with Globex', copy.start - 5 * 60_000, copy.end + 5 * 60_000);
  await store.updateTask(1, { state: 'done' });
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: DAY, estimate_minutes: 30 });

  assert.equal(await tick(at('17:05', EVE)), 1);
  assert.equal(store.plans.length, 1, 'the plan is adjusted in place');
  const plan = store.plans[0];
  assert.equal(plan.id, made.id);
  assert.equal(plan.status, 'proposed', 'a booked plan whose blocks changed has to be booked again');
  // (A task that no longer fits in one piece can come back as two blocks.)
  assert.deepEqual([...new Set(plan.blocks.filter((block) => !block.removed).map((block) => block.title))].sort(), ['Reply to the client', 'Write the launch copy']);
  // The footer's event is still on the calendar until the plan is booked again, and then it goes.
  assert.ok(plan.blocks.some((block) => block.removed && block.title === 'Fix the footer' && block.event));
  assert.match(plan.note, /^Adjusted automatically: /);
  assert.match(plan.note, /Added Reply to the client at \d\d:\d\d/);
  assert.match(plan.note, /Moved Write the launch copy to \d\d:\d\d/);
  assert.match(plan.note, /Removed Fix the footer \(it is done/);
  const [note] = told();
  assert.equal(note.title, 'Plan for Wed, Jun 12 adjusted');
  assert.match(note.body, /- Added Reply to the client at \d{1,2}(:\d\d)? [AP]M/);
  assert.match(note.body, /- Moved Write the launch copy to /);
  assert.match(note.body, /book it again/);
  const described = (await call('GET', `/plans/${plan.id}`)).json();
  assert.match(described.note, /Added Reply to the client at \d{1,2}(:\d\d)? [AP]M/); // clients see times the way they write them

  // Booking again takes the finished task's event off the calendar.
  await call('POST', `/plans/${plan.id}/lock`);
  assert.ok(written.removed.length >= 1);

  // A later run with nothing new changes nothing and says nothing.
  const revision = store.plans[0].revision;
  store.autoPlanRuns.length = 0;
  assert.equal(await tick(at('17:20', EVE)), 1);
  assert.equal(store.plans[0].revision, revision);
  assert.equal(told().length, 1);
});

test('planned by project, a block stays when the project\'s lead task is finished, instead of being removed and added again', async () => {
  const { call, tick, told, store, base, client } = await setup();
  await store.upsertTask({ ...base, external_id: 'A-9', title: 'Second task', state: 'open', planned_for: DAY, estimate_minutes: 30 });
  await call('PATCH', '/planning/settings', { plan_by: 'project' });
  const made = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  store.plans[0].origin = 'auto';
  const before = made.blocks.length;
  assert.ok(before >= 1 && made.blocks.every((block) => block.title === 'Acme Co - Site'));
  assert.ok(client);
  await store.updateTask(1, { state: 'done' }); // the project's lead task
  store.autoPlanRuns.length = 0;
  await tick(at('17:05', EVE));
  const plan = store.plans[0];
  assert.equal(plan.blocks.filter((item) => !item.removed && item.title === 'Acme Co - Site').length, before);
  assert.equal(plan.blocks.filter((item) => item.removed).length, 0);
  assert.equal(told().filter((item) => /adjusted/.test(item.title)).length, 0, 'nothing to say: the same block still stands');
});

test('what you took out of a plan by hand is not put back by a later automatic run', async () => {
  const { call, tick, store } = await setup();
  assert.equal(await tick(at('17:00', EVE)), 1);
  const plan = store.plans[0];
  const keep = plan.blocks.find((block) => block.title === 'Fix the footer');
  const saved = await call('PATCH', `/plans/${plan.id}`, { blocks: [{ id: keep.id, task_id: keep.task_id, start: new Date(keep.start).toISOString(), end: new Date(keep.end).toISOString() }] });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual(store.plans[0].blocks.map((block) => block.title), ['Fix the footer']);
  store.autoPlanRuns.length = 0;
  assert.equal(await tick(at('17:30', EVE)), 1);
  assert.deepEqual(store.plans[0].blocks.map((block) => block.title), ['Fix the footer']);
});

test('what you added stays where it is, after hours and under a meeting, until its task is done', async () => {
  const { call, tick, store, meeting, base } = await setup();
  meeting('Workshop', at('09:00'), at('17:00'));
  await call('POST', '/calendars/sync');
  const made = (await call('POST', '/plans', { kind: 'day', date: DAY, claude: false })).json();
  store.plans[0].origin = 'auto';
  // It does not rank (no date, not started), and the day is full.
  await store.upsertTask({ ...base, external_id: 'A-9', title: 'Send the invoice', state: 'open', estimate_minutes: 30 });
  assert.equal((await call('POST', `/plans/${made.id}/tasks`, { task_id: 3 })).statusCode, 200);
  const added = () => store.plans[0].blocks.filter((block) => block.title === 'Send the invoice' && !block.removed);
  const [before] = added();
  assert.ok(before.added && before.start >= at('17:00'));
  meeting('Dinner', before.start, before.end);
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: DAY, estimate_minutes: 30 });
  await tick(at('17:05', EVE));
  assert.match(store.plans[0].note, /^Adjusted automatically: /);
  assert.doesNotMatch(store.plans[0].note, /Send the invoice/);
  assert.deepEqual(added().map((block) => [block.start, block.end, block.added]), [[before.start, before.end, true]]);
  await store.updateTask(3, { state: 'done' });
  store.autoPlanRuns.length = 0;
  await tick(at('17:20', EVE));
  assert.deepEqual(added(), []);
  assert.match(store.plans[0].note, /Removed Send the invoice \(it is done\)/);
});

test('a week is adjusted around what you added on a day that has passed', async () => {
  const { call, store, base } = await setup();
  const made = (await call('POST', '/plans', { kind: 'week', date: DAY, claude: false })).json();
  await store.upsertTask({ ...base, external_id: 'A-9', title: 'Send the invoice', state: 'open', estimate_minutes: 30 });
  const invoice = { id: 'mine', task_id: 3, title: 'Send the invoice', start: at('09:00', '2030-06-10'), end: at('09:30', '2030-06-10'), added: true };
  store.plans[0].blocks = [invoice];
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: DAY, estimate_minutes: 30 });
  const deps = { store, userId: 1, locale: 'en-US', credentials: { google: [] }, fetch, google: realGoogle, agentOnline: async () => false };
  const { plan } = await adjustPlan(deps, await store.getPlan(made.id), { now: at('08:00') });
  assert.deepEqual(plan.blocks.filter((block) => block.id === 'mine').map((block) => [block.start, block.added]), [[invoice.start, true]]);
});

test('with the AI on, the person is told when its plan has come back, not before', async () => {
  const { call, tick, told, store } = await setup({ agent: true, ai: true });
  assert.equal(await tick(at('17:00', EVE)), 1);
  const plan = store.plans[0];
  assert.equal(plan.status, 'drafting');
  assert.equal(told().length, 0);
  assert.equal(store.launches.filter((launch) => launch.action === 'plan').length, 1);
  assert.equal(await tick(at('17:01', EVE)), 0); // still waiting
  const answer = { summary: 'Footer first.', blocks: [{ task_id: 1, start: `${DAY}T08:30`, end: `${DAY}T09:30`, reason: 'overdue' }], deferred: [] };
  await call('POST', `/plans/${plan.id}/proposal`, { output: answer });
  assert.equal(await tick(at('17:02', EVE)), 1);
  assert.equal(told().length, 1);
  assert.match(told()[0].title, /is ready/);
  assert.match(told()[0].body, /Footer first\./);
  assert.equal(await tick(at('17:03', EVE)), 0);
  assert.equal(told().length, 1);
});

test('a plan the AI never answers is settled as the rule-based one, and the person is told', async () => {
  const { tick, told, store } = await setup({ agent: true, ai: true });
  await tick(at('17:00', EVE));
  store.plans[0].updated_at = new Date(Date.now() - 10 * 60_000).toISOString();
  assert.equal(await tick(at('17:05', EVE)), 1);
  assert.equal(store.plans[0].status, 'proposed');
  assert.match(store.plans[0].note, /did not answer in time/);
  assert.equal(told().length, 1);
});

test('a day you planned yourself is left alone: the run for it is skipped and says nothing', async () => {
  for (const kind of ['day', 'week']) {
    const { call, tick, told, store, base } = await setup();
    await call('POST', '/plans', { kind, date: DAY, claude: false });
    const before = structuredClone(store.plans);
    await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: DAY, estimate_minutes: 30 });
    await tick(at('17:05', EVE));
    assert.deepEqual(store.plans, before, `a ${kind} plan of your own`);
    assert.equal(told().length, 0);
    assert.equal(store.autoPlanRuns[0].outcome, 'skipped');
  }
});

test('the weekly run skips the days you planned yourself, and the tasks on them', async () => {
  const { call, tick, store, base } = await setup({ agent: true, ai: true });
  await call('PATCH', '/planning/settings', { auto_day: false, auto_week: true, auto_week_day: 5, auto_week_time: '15:00', use_claude: false });
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: '2030-06-18', estimate_minutes: 30 });
  const own = (await call('POST', '/plans', { kind: 'day', date: '2030-06-18', claude: false })).json(); // the Tuesday
  const theirs = new Set(own.blocks.map((block) => block.task_id));
  await store.upsertTask({ ...base, external_id: 'A-4', title: 'Send the invoice', state: 'open', due_date: '2030-06-18', estimate_minutes: 30 });
  await call('PATCH', '/planning/settings', { use_claude: true });
  await tick(at('15:00', '2030-06-14'));
  const plan = store.plans.find((item) => item.kind === 'week');
  assert.deepEqual([plan.start_date, plan.end_date], ['2030-06-17', '2030-06-21']);
  const onTuesday = (block) => block.start >= at('00:00', '2030-06-18') && block.start < at('00:00', '2030-06-19');
  assert.ok(plan.blocks.length && !plan.blocks.some(onTuesday));
  assert.ok(!plan.blocks.some((block) => theirs.has(block.task_id)));
  // The AI is held to the same: what it puts on that day is dropped.
  const task = plan.blocks[0].task_id;
  await call('POST', `/plans/${plan.id}/proposal`, { output: { summary: 's', deferred: [], blocks: [
    { task_id: task, start: '2030-06-18T13:00', end: '2030-06-18T14:00', reason: 'r' }, { task_id: task, start: '2030-06-19T13:00', end: '2030-06-19T14:00', reason: 'r' }] } });
  const answered = store.plans.find((item) => item.id === plan.id);
  assert.equal(answered.source, 'claude');
  assert.equal(answered.blocks.length, 1);
  assert.ok(!answered.blocks.some(onTuesday));
});

test('a week pm planned before is adjusted around a day you have since planned yourself', async () => {
  const { call, tick, store, base } = await setup();
  await call('PATCH', '/planning/settings', { auto_day: false, auto_week: true, auto_week_day: 5, auto_week_time: '15:00' });
  await tick(at('15:00', '2030-06-14'));
  const [week] = store.plans;
  const monday = week.blocks.map((block) => ({ ...block }));
  await store.upsertTask({ ...base, external_id: 'A-3', title: 'Reply to the client', state: 'open', planned_for: '2030-06-17', estimate_minutes: 30 });
  await call('POST', '/plans', { kind: 'day', date: '2030-06-17', claude: false }); // your own Monday, with the same tasks
  await store.upsertTask({ ...base, external_id: 'A-4', title: 'Send the invoice', state: 'open', due_date: '2030-06-19', estimate_minutes: 30 });
  store.autoPlanRuns.length = 0;
  await tick(at('15:10', '2030-06-14'));
  const blocks = store.plans.find((item) => item.id === week.id).blocks.filter((block) => !block.removed);
  const onMonday = (block) => block.start < at('00:00', '2030-06-18');
  assert.deepEqual(blocks.filter(onMonday).map((block) => [block.task_id, block.start, block.end]), monday.filter(onMonday).map((block) => [block.task_id, block.start, block.end]));
  assert.ok(blocks.some((block) => block.title === 'Send the invoice' && !onMonday(block)));
});

test('next week is planned on its day, and a person who has not switched it on gets nothing', async () => {
  const { call, tick, store } = await setup();
  await call('PATCH', '/planning/settings', { auto_day: false, auto_week: true, auto_week_day: 5, auto_week_time: '15:00' });
  assert.equal(await tick(at('15:00', '2030-06-14')), 1); // the Friday
  const [plan] = store.plans;
  assert.deepEqual([plan.kind, plan.start_date, plan.end_date, plan.origin], ['week', '2030-06-17', '2030-06-21', 'auto']);
  await call('PATCH', '/planning/settings', { auto_week: false });
  store.autoPlanRuns.length = 0;
  store.plans.length = 0;
  assert.equal(await tick(at('15:00', '2030-06-14')), 0);
  assert.equal(store.plans.length, 0);
});

test('a plan that could not be made is said once and not tried again', async () => {
  const { tick, told, store } = await setup();
  const failing = store.listPlans;
  store.listPlans = async () => { throw new Error('the database went away'); };
  const logged = console.error;
  console.error = () => {};
  try {
    assert.equal(await tick(at('17:00', EVE)), 0);
  } finally {
    console.error = logged;
  }
  store.listPlans = failing;
  assert.match(told()[0].title, /^Could not plan Wed, Jun 12$/);
  assert.match(told()[0].body, /database went away/);
  assert.equal(await tick(at('17:10', EVE)), 0);
  assert.equal(told().length, 1);
});

test('the notification is on by default for everyone who chose a channel, even when their choices were saved before it existed', () => {
  const settings = { channel: 'email', digest: false, events: { overdue: true } };
  const item = { kind: 'plan', created_at: new Date().toISOString() };
  assert.equal(wanted([item], settings, Date.now()).length, 1);
  assert.equal(wanted([item], { ...settings, events: { plan: false } }, Date.now()).length, 0);
});
