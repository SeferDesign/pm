import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { callSummaryRequest, checkCounts, cleanPmNotePath, conflictOriginalPath, fileNameFor, freePath, noteSnippet, actionSections, noteTasksRequest, pathFor, placeNote, readCallSummary, readNoteTasks, readSpeakerNames, speakerLabels, taskKey } from '../src/pm-notes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };

async function setup() {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme-co', name: 'Acme Co', color: '#ff0000' });
  const project = await store.createProject({ client_id: client.id, slug: 'site-rebuild', name: 'Site rebuild' });
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {} });
  const call = (method, url, payload) => inject(app, { method, url, headers: auth, ...(payload !== undefined && { payload }) });
  return { store, client, project, call };
}

test('note paths stay inside the folder and follow the note\'s ties', () => {
  assert.equal(cleanPmNotePath('Acme Co/Site rebuild/Kickoff.md'), 'Acme Co/Site rebuild/Kickoff.md');
  for (const bad of ['../x.md', 'a/../b.md', '.hidden/x.md', 'x.txt', '.md', 'a//b.md', 'a/b:c.md', 42, '']) assert.equal(cleanPmNotePath(bad), null, String(bad));
  const ties = { client: { name: 'Acme Co' }, project: { name: 'Site rebuild' } };
  assert.equal(pathFor(ties, fileNameFor('Kick/off: notes')), 'Acme Co/Site rebuild/Kick-off- notes.md');
  assert.equal(pathFor({}, fileNameFor('')), 'Untitled.md');
  assert.equal(pathFor({ client: { name: 'Acme Co' } }, fileNameFor('Ideas')), 'Acme Co/Ideas.md');
  assert.equal(fileNameFor('Kickoff', { external_id: 'SDC-19' }), 'SDC-19 Kickoff.md');
  assert.equal(taskKey({ external_id: 'example/site#12' }), 'site-12');
  assert.equal(freePath('A/Idea.md', new Set(['a/idea.md', 'a/idea 2.md'])), 'A/Idea 3.md');
});

test('a note belongs to the client and project its folders name', () => {
  const clients = [{ id: 1, slug: 'acme-co', name: 'Acme Co' }];
  const projects = [{ id: 7, client_id: 1, slug: 'site-rebuild', name: 'Site rebuild' }];
  assert.deepEqual(Object.values(placeNote('acme co/Site Rebuild/x.md', clients, projects)).map((item) => item?.id), [1, 7]);
  assert.deepEqual(Object.values(placeNote('Acme Co/x.md', clients, projects)).map((item) => item?.id), [1, undefined]);
  assert.deepEqual(Object.values(placeNote('x.md', clients, projects)), [null, null]);
});

test('notes are created, listed, saved with their version and deleted as tombstones', async () => {
  const { project, call } = await setup();
  const made = await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id });
  assert.equal(made.statusCode, 201, made.body);
  const note = made.json();
  assert.equal(note.path, 'Acme Co/Site rebuild/Kickoff.md');
  assert.deepEqual([note.title, note.version, note.client.slug, note.project.id], ['Kickoff', 1, 'acme-co', project.id]);
  // A second note with the same title gets its own file.
  assert.equal((await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id })).json().path, 'Acme Co/Site rebuild/Kickoff 2.md');

  const saved = await call('PUT', `/v1/notes/pm/${note.id}`, { content: '# Kickoff\n\n- call Dana', base_version: 1 });
  assert.equal(saved.json().version, 2);
  // An editor that still has version 1 is told, and given the current note.
  const stale = await call('PUT', `/v1/notes/pm/${note.id}`, { content: 'older', base_version: 1 });
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.json().note.content, '# Kickoff\n\n- call Dana');

  const listed = (await call('GET', `/v1/notes/pm?project=${project.id}`)).json();
  assert.equal(listed.length, 2);
  assert.equal(listed[0].content, undefined);
  assert.equal((await call('POST', '/v1/notes/pm', { path: note.path, content: 'x' })).statusCode, 409);

  assert.equal((await call('DELETE', `/v1/notes/pm/${note.id}?base_version=1`)).statusCode, 409);
  assert.equal((await call('DELETE', `/v1/notes/pm/${note.id}?base_version=2`)).statusCode, 204);
  assert.equal((await call('GET', '/v1/notes/pm')).json().length, 1);
  const all = (await call('GET', '/v1/notes/pm?deleted=true&content=true')).json();
  assert.deepEqual(all.find((item) => item.id === note.id).deleted, true);
  // A file made again at that path (from the Mac) brings the note back.
  const back = await call('POST', '/v1/notes/pm', { path: note.path, content: '# Again' });
  assert.deepEqual([back.statusCode, back.json().id, back.json().version], [201, note.id, 4]);
});

test('a note is tied to a task, project, client or nothing, and retying moves its file', async () => {
  const { store, client, project, call } = await setup();
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', external_id: 'SDC-19', title: 'Notes', state: 'open' }, { quiet: true });
  const made = (await call('POST', '/v1/notes/pm', { title: 'Plan', task: 1 })).json();
  assert.deepEqual([made.path, made.tie, made.task.external_id, made.project.id, made.client.slug], ['Acme Co/Site rebuild/SDC-19 Plan.md', 'task', 'SDC-19', project.id, 'acme-co']);
  // A task's note is its project's and client's too.
  assert.equal((await call('GET', '/v1/notes/pm?task=1')).json().length, 1);
  assert.equal((await call('GET', `/v1/notes/pm?project=${project.id}`)).json().length, 1);
  assert.equal((await call('GET', '/v1/notes/pm?client=acme-co')).json().length, 1);

  const toClient = (await call('PUT', `/v1/notes/pm/${made.id}`, { client: 'acme-co' })).json();
  assert.deepEqual([toClient.path, toClient.tie, toClient.task, toClient.version], ['Acme Co/Plan.md', 'client', null, 2]);
  const loose = (await call('PUT', `/v1/notes/pm/${made.id}`, { client: null, project: null, task: null })).json();
  assert.deepEqual([loose.path, loose.tie, loose.client], ['Plan.md', 'none', null]);
  assert.equal((await call('GET', '/v1/notes/pm?client=acme-co')).json().length, 0);

  // A file made on the Mac is tied by its folders.
  const fromMac = (await call('POST', '/v1/notes/pm', { path: 'acme co/Site Rebuild/Call.md', content: '# Call' })).json();
  assert.deepEqual([fromMac.tie, fromMac.project.id], ['project', project.id]);
  assert.equal((await call('POST', '/v1/notes/pm', { title: 'x', task: 99 })).statusCode, 404);
});

test('highlighted text becomes a question for AI, answered through pm agent', async () => {
  const { store, project, call } = await setup();
  const note = (await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: 'Send Dana the quote' })).statusCode, 409); // no agent
  await store.setSetting('agent_seen_at', new Date().toISOString());
  // Nothing highlighted: the whole note is used.
  const written = (await call('POST', '/v1/notes/pm', { title: 'Plan', content: '- [ ] Book the venue', project: project.id })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${written.id}/tasks`, {})).statusCode, 202);
  assert.match((await call('POST', '/v1/launches/claim', { host: 'mac' })).json().ai.prompt, /Passage \(the whole note\):\n"""\n- \[ \] Book the venue/);
  const asked = await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: 'Send Dana the quote' });
  assert.equal(asked.statusCode, 202, asked.body);

  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.equal(claim.launch.action, 'ai');
  assert.match(claim.ai.prompt, /Send Dana the quote/);
  assert.match(claim.ai.prompt, /Project: Site rebuild/);
  assert.ok(claim.ai.schema.properties.tasks);
  assert.equal((await call('GET', `/v1/notes/pm/suggestions/${asked.json().id}`)).json().status, 'running');

  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI proposed 1 task', output: { tasks: [{ title: ' Send Dana the quote ', body: '' }, { title: '' }] } });
  const answer = (await call('GET', `/v1/notes/pm/suggestions/${asked.json().id}`)).json();
  assert.deepEqual([answer.status, answer.tasks, answer.project.id], ['done', [{ title: 'Send Dana the quote', body: '' }], project.id]);
});

test('text selected in another app becomes a question for AI too, with no note', async () => {
  const { store, project, call } = await setup();
  assert.equal((await call('POST', '/v1/tasks/from-text', { text: '- Call Dana\n- Send the quote' })).statusCode, 409); // no agent
  await store.setSetting('agent_seen_at', new Date().toISOString());
  assert.equal((await call('POST', '/v1/tasks/from-text', { text: '  ' })).statusCode, 400);
  const asked = await call('POST', '/v1/tasks/from-text', { text: '- Call Dana\n- Send the quote', project: project.id });
  assert.equal(asked.statusCode, 202, asked.body);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.system, /chose to split it/);
  assert.doesNotMatch(claim.ai.system, /passage asks for nothing/);
  assert.equal(claim.ai.prompt, 'Project: Site rebuild (client Acme Co)\n\nPassage:\n"""\n- Call Dana\n- Send the quote\n"""');
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI proposed 2 tasks', output: { tasks: [{ title: 'Call Dana' }, { title: 'Send the quote' }] } });
  const answer = (await call('GET', `/v1/notes/pm/suggestions/${asked.json().id}`)).json();
  assert.deepEqual([answer.status, answer.tasks.map((task) => task.title), answer.project.id], ['done', ['Call Dana', 'Send the quote'], project.id]);
});

test('a call transcript gets an AI summary and speaker-name suggestions through pm agent', async () => {
  const { store, project, call } = await setup();
  const content = '# Meeting with Example Co\n\n**You** (10:02): Thanks for joining, Dana.\n**Speaker 1** (10:02): Happy to be here.\n**Speaker 2** (10:03): Morning.\n';
  const note = (await call('POST', '/v1/notes/pm', { title: 'Meeting with Example Co', content, project: project.id })).json();
  const empty = (await call('POST', '/v1/notes/pm', { title: 'No speakers' })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/call-summary`, {})).statusCode, 409); // no agent
  await store.setSetting('agent_seen_at', new Date().toISOString());

  const summary = await call('POST', `/v1/notes/pm/${note.id}/call-summary`, {});
  assert.equal(summary.statusCode, 202, summary.body);
  let claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Transcript:\n"""\n# Meeting with Example Co/);
  assert.ok(claim.ai.schema.properties.action_items);
  assert.equal((await call('GET', `/v1/notes/pm/ai/${summary.json().id}`)).json().status, 'running');
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI answered', output: { summary: ' A kickoff. ', decisions: ['Ship Monday', ''], action_items: ['Dana  sends the quote'] } });
  const read = (await call('GET', `/v1/notes/pm/ai/${summary.json().id}`)).json();
  assert.deepEqual([read.status, read.purpose, read.summary], ['done', 'call-summary', { summary: 'A kickoff.', decisions: ['Ship Monday'], action_items: ['Dana sends the quote'] }]);

  const names = await call('POST', `/v1/notes/pm/${note.id}/speaker-names`, {});
  assert.equal(names.statusCode, 202, names.body);
  claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Speakers to name: Speaker 1, Speaker 2/);
  await call('POST', `/v1/launches/${claim.launch.id}/finish`, { ok: true, message: 'AI answered', output: { speakers: [{ label: 'Speaker 1', name: 'Dana', reason: 'You thank Dana' }, { label: 'Speaker 9', name: 'X', reason: '' }] } });
  const named = (await call('GET', `/v1/notes/pm/ai/${names.json().id}`)).json();
  assert.deepEqual(named.speakers, [{ label: 'Speaker 1', name: 'Dana', reason: 'You thank Dana' }]);
  assert.equal((await call('POST', `/v1/notes/pm/${empty.id}/speaker-names`, {})).statusCode, 400);
  // Each route only reads its own answers.
  const asked = (await call('POST', `/v1/notes/pm/${note.id}/tasks`, { selection: 'x' })).json();
  assert.equal((await call('GET', `/v1/notes/pm/ai/${asked.id}`)).statusCode, 404);
  assert.equal((await call('GET', `/v1/notes/pm/suggestions/${names.json().id}`)).statusCode, 404);
});

test('a recorded meeting gets its own folder: the transcript is moved in and its notes made beside it, both keeping their ties', async () => {
  const { project, call } = await setup();
  const transcript = (await call('POST', '/v1/notes/pm', { title: 'Meeting with Acme Co', content: '# Meeting with Acme Co, 11 Dec 2026 · Transcript\n', project: project.id })).json();
  assert.equal(transcript.path, 'Acme Co/Site rebuild/Meeting with Acme Co.md');
  const moved = await call('PUT', `/v1/notes/pm/${transcript.id}`, { path: 'Acme Co/Site rebuild/Meeting with Acme Co 2026-12-11/Transcript.md' });
  assert.equal(moved.statusCode, 200, moved.body);
  assert.deepEqual([moved.json().path, moved.json().project.id, moved.json().title], ['Acme Co/Site rebuild/Meeting with Acme Co 2026-12-11/Transcript.md', project.id, 'Meeting with Acme Co, 11 Dec 2026 · Transcript']);
  const notes = (await call('POST', '/v1/notes/pm', { path: 'Acme Co/Site rebuild/Meeting with Acme Co 2026-12-11/Notes.md', content: '# Meeting with Acme Co, 11 Dec 2026\n', project: project.id })).json();
  assert.deepEqual([notes.project.id, notes.title], [project.id, 'Meeting with Acme Co, 11 Dec 2026']);
  // A second meeting with the same name that day finds the folder taken.
  const again = (await call('POST', '/v1/notes/pm', { title: 'Meeting with Acme Co', project: project.id })).json();
  assert.equal((await call('PUT', `/v1/notes/pm/${again.id}`, { path: 'Acme Co/Site rebuild/Meeting with Acme Co 2026-12-11/Transcript.md' })).statusCode, 409);
});

test('transcript AI helpers find speakers and clean answers', () => {
  assert.deepEqual(speakerLabels('**Speaker 2** (1): a\n**You** (2): b\n**Speaker 1** (3): c\n**Speaker 2** (4): d'), ['Speaker 2', 'Speaker 1']);
  assert.deepEqual(readCallSummary(null), { summary: '', decisions: [], action_items: [] });
  assert.deepEqual(readSpeakerNames({ speakers: [{ label: 'Speaker 1', name: ' Dana   Lee ' }] }, ['Speaker 1']), [{ label: 'Speaker 1', name: 'Dana Lee', reason: '' }]);
  assert.match(callSummaryRequest({ note: { title: 'Call' }, transcript: 'hi' }).prompt, /^Note: Call\n\nTranscript:\n"""\nhi\n"""$/);
});

test('the AI request names the note and passage, and its answer is cleaned up', () => {
  const request = noteTasksRequest({ selection: 'Fix the footer', note: { title: 'Ideas' }, project: null });
  assert.equal(request.prompt, 'Note: Ideas\n\nPassage:\n"""\nFix the footer\n"""');
  assert.deepEqual(readNoteTasks({ tasks: [{ title: 'a\n b' }, { body: 'x' }] }), [{ title: 'a b', body: '' }]);
  assert.deepEqual(readNoteTasks(null), []);
});

test('the AI is told where the note lists what to do, and told to find every task once, the Action items one winning', () => {
  const note = '# Kickoff\n\n## Notes\n\nDana will send the quote.\n\n## Action Items\n\n- [ ] Send Dana the quote\n\n### **Next steps**\n\n- Book the venue';
  assert.deepEqual(actionSections(note), ['Action Items', 'Next steps']);
  assert.deepEqual(actionSections('## Actions taken\n\n## Notes\n#todo not a heading'), []);
  const request = noteTasksRequest({ selection: note, note: { title: 'Kickoff' }, whole: true });
  assert.match(request.prompt, /^Note: Kickoff\nAction item sections in the passage: "Action Items", "Next steps"\n\nPassage \(the whole note\):/);
  assert.match(request.system, /every distinct piece of work/);
  assert.match(request.system, /Return it once, never twice/);
  assert.match(request.system, /Action items.*authority/s);
  assert.ok(request.schema.properties.tasks.items.properties.from_action_items);
});

test('the same work is listed once, the Action items version wins and keeps the detail, and those come first', () => {
  const found = readNoteTasks({ tasks: [
    { title: 'Book the venue', body: 'Ask for the garden room.' },
    { title: 'Send the quote to Dana.', body: 'She wants it Friday.' },
    { title: 'send Dana the quote', body: '', from_action_items: true },
    { title: 'Send the quote to dana', body: '' },
    { title: 'Order the signs', body: '' },
    { title: 'Book the venue', body: 'Ask for the garden room.', from_action_items: true }
  ] });
  // "Send Dana the quote" and "Send the quote to Dana." read differently, so the AI is trusted to merge those; exact repeats are removed here.
  assert.deepEqual(found, [
    { title: 'Book the venue', body: 'Ask for the garden room.' },
    { title: 'send Dana the quote', body: '' },
    { title: 'Send the quote to Dana.', body: 'She wants it Friday.' },
    { title: 'Order the signs', body: '' }
  ]);
  const merged = readNoteTasks({ tasks: [{ title: 'Call Sam', body: 'About the invoice.' }, { title: 'call sam!', body: 'Number is in the thread.', from_action_items: true }] });
  assert.deepEqual(merged, [{ title: 'call sam!', body: 'Number is in the thread.\n\nAbout the invoice.' }]);
  assert.equal(readNoteTasks({ tasks: Array.from({ length: 40 }, (_, index) => ({ title: `Task ${index}` })) }).length, 30);
});

test('a long note is read whole, without highlighting anything', async () => {
  const { store, project, call } = await setup();
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const long = `# Kickoff\n\n${'We talked about the site for a while. '.repeat(1500)}\n\n## Action items\n\n- [ ] Send Dana the quote\n`;
  assert.ok(long.length > 20000 && long.length < 100000);
  const note = (await call('POST', '/v1/notes/pm', { title: 'Kickoff', content: long, project: project.id })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/tasks`, {})).statusCode, 202);
  const claim = (await call('POST', '/v1/launches/claim', { host: 'mac' })).json();
  assert.match(claim.ai.prompt, /Action item sections in the passage: "Action items"/);
  assert.match(claim.ai.prompt, /- \[ \] Send Dana the quote/);
  const tooLong = (await call('POST', '/v1/notes/pm', { title: 'Huge', content: 'x'.repeat(100001), project: project.id }));
  if (tooLong.statusCode === 201) {
    const refused = await call('POST', `/v1/notes/pm/${tooLong.json().id}/tasks`, {});
    assert.deepEqual([refused.statusCode, refused.json().error], [400, 'The note is longer than 100,000 characters: highlight the part to turn into tasks']);
  }
});

test('the agent\'s sync report shows which notes the Mac copy is behind on, and a sync can be asked for', async () => {
  const { store, project, call } = await setup();
  const one = (await call('POST', '/v1/notes/pm', { title: 'One', project: project.id })).json();
  const two = (await call('POST', '/v1/notes/pm', { title: 'Two', project: project.id })).json();
  // Nothing reported yet: nothing is known about the Mac copy.
  assert.equal(one.mac_sync, null);
  assert.deepEqual([(await call('GET', '/v1/notes/sync')).json().last, (await call('GET', '/v1/notes/sync')).json().waiting], [null, null]);

  assert.equal((await call('POST', '/v1/notes/sync/report', { ok: true, host: 'mac', summary: 'Notes: 2 written here.', received: 2, synced: { [one.id]: one.version, [two.id]: two.version } })).statusCode, 200);
  let listed = (await call('GET', '/v1/notes/pm')).json();
  assert.deepEqual(listed.map((note) => note.mac_sync), ['synced', 'synced']);
  let status = (await call('GET', '/v1/notes/sync')).json();
  assert.deepEqual([status.last.ok, status.last.received, status.waiting, status.notes, status.conflict_copies], [true, 2, 0, 2, 0]);

  // Edited in an app: the file is behind until the agent's next sync. A failed sync changes nothing about that.
  await call('PUT', `/v1/notes/pm/${one.id}`, { content: '# One\n\nmore', base_version: one.version });
  listed = (await call('GET', '/v1/notes/pm')).json();
  assert.deepEqual(listed.map((note) => [note.title, note.mac_sync]), [['One', 'waiting'], ['Two', 'synced']]);
  await call('POST', '/v1/notes/sync/report', { ok: false, error: 'the folder is missing' });
  status = (await call('GET', '/v1/notes/sync')).json();
  assert.deepEqual([status.last.ok, status.last.error, status.waiting], [false, 'the folder is missing', 1]);
  assert.equal((await call('GET', `/v1/notes/pm/${two.id}`)).json().mac_sync, 'synced');

  // Conflict copies are named by the agent and are marked.
  const copy = (await call('POST', '/v1/notes/pm', { path: 'Acme Co/Site rebuild/One (conflict 2026-12-09).md', content: 'mine' })).json();
  assert.equal(copy.conflict_copy, true);
  assert.equal(one.conflict_copy, false);
  assert.equal((await call('GET', '/v1/notes/sync')).json().conflict_copies, 1);

  // "Sync now" is queued for the agent, and refused when no agent is running.
  assert.equal((await call('POST', '/v1/notes/sync')).statusCode, 409);
  await store.setSetting('agent_seen_at', new Date().toISOString());
  const queued = await call('POST', '/v1/notes/sync');
  assert.equal(queued.statusCode, 202);
  assert.equal((await store.getLaunch(queued.json().id)).action, 'notes-sync');
});

test('a note\'s outline lists its client\'s unfinished projects with their open tasks, or just its own project', async () => {
  const { store, client, project, call } = await setup();
  const later = await store.createProject({ client_id: client.id, slug: 'retainer', name: 'Retainer' });
  const finished = await store.createProject({ client_id: client.id, slug: 'old', name: 'Old', status: 'done' });
  const task = (extra) => store.upsertTask({ client_id: client.id, source: 'linear', state: 'open', ...extra }, { quiet: true });
  await task({ project_id: project.id, external_id: 'SDC-1', title: 'One' });
  await task({ project_id: project.id, external_id: 'SDC-2', title: 'Done already', state: 'done' });
  await task({ project_id: later.id, external_id: 'SDC-3', title: 'Three' });
  await task({ project_id: finished.id, external_id: 'SDC-4', title: 'Four' });
  await task({ project_id: null, external_id: 'SDC-5', title: 'Loose' });

  const standalone = (await call('POST', '/v1/notes/pm', { title: 'Alone' })).json();
  assert.deepEqual((await call('GET', `/v1/notes/pm/${standalone.id}/outline`)).json(), { client: null, project: null, projects: [], tasks: [] });

  const forClient = (await call('POST', '/v1/notes/pm', { title: 'Call', client: 'acme-co' })).json();
  const outline = (await call('GET', `/v1/notes/pm/${forClient.id}/outline`)).json();
  assert.equal(outline.client.slug, 'acme-co');
  assert.equal(outline.project, null);
  assert.deepEqual(outline.projects.map((item) => [item.name, item.tasks.map((one) => one.external_id)]), [['Site rebuild', ['SDC-1']], ['Retainer', ['SDC-3']]]);
  assert.deepEqual(outline.tasks.map((one) => one.external_id), ['SDC-5']);
  assert.ok(!outline.projects.some((item) => item.id === finished.id));

  const forProject = (await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id })).json();
  const limited = (await call('GET', `/v1/notes/pm/${forProject.id}/outline`)).json();
  assert.deepEqual([limited.project.id, limited.projects.map((item) => item.name), limited.tasks], [project.id, ['Site rebuild'], []]);
  assert.deepEqual(limited.projects[0].tasks.map((one) => one.external_id), ['SDC-1']);
});

test('a meeting started for a client and project has that project\'s open tasks beside it, also once moved into a meeting folder', async () => {
  const { store, client, project, call } = await setup();
  const other = await store.createProject({ client_id: client.id, slug: 'retainer', name: 'Retainer' });
  const task = (extra) => store.upsertTask({ client_id: client.id, source: 'linear', state: 'open', ...extra }, { quiet: true });
  await task({ project_id: project.id, external_id: 'SDC-1', title: 'One' });
  await task({ project_id: project.id, external_id: 'SDC-2', title: 'Two', due_date: '2026-12-14' });
  await task({ project_id: other.id, external_id: 'SDC-3', title: 'Elsewhere' });
  const note = (await call('POST', '/v1/workflows/meeting', { client: 'acme-co', project: project.id })).json();
  const outline = (await call('GET', `/v1/notes/pm/${note.id}/outline`)).json();
  assert.deepEqual([outline.client.slug, outline.project.id], ['acme-co', project.id]);
  assert.deepEqual(outline.projects.map((item) => item.tasks.map((one) => one.external_id)), [['SDC-1', 'SDC-2']]);
  // The recorder moves a note into its meeting folder: its ties, and so its tasks, stay.
  await call('PUT', `/v1/notes/pm/${note.id}`, { path: 'Acme Co/Site rebuild/Call 2026-12-11/Notes.md' });
  const moved = (await call('GET', `/v1/notes/pm/${note.id}/outline`)).json();
  assert.deepEqual(moved.projects.map((item) => item.tasks.length), [2]);
});

test('the Meeting workflow starts a note for a client, and a project of theirs, to fill in', async () => {
  const { store, project, call } = await setup();
  const other = await store.createClient({ slug: 'other', name: 'Other' });
  const made = await call('POST', '/v1/workflows/meeting', { client: 'acme-co', project: project.id, date: '2026-12-11' });
  assert.equal(made.statusCode, 201, made.body);
  const note = made.json();
  assert.deepEqual([note.title, note.path, note.tie, note.client.slug, note.project.id], ['Meeting 2026-12-11', 'Acme Co/Site rebuild/Meeting 2026-12-11.md', 'project', 'acme-co', project.id]);
  assert.match(note.content, /\*\*Client:\*\* Acme Co\n\*\*Project:\*\* Site rebuild\n\*\*Date:\*\* 2026-12-11/);
  assert.match(note.content, /## Action items/);
  // Another on the same day gets its own file; a client alone, and a title, work too.
  assert.equal((await call('POST', '/v1/workflows/meeting', { client: 'acme-co', project: project.id, date: '2026-12-11' })).json().path, 'Acme Co/Site rebuild/Meeting 2026-12-11 2.md');
  const named = (await call('POST', '/v1/workflows/meeting', { client: 'acme-co', title: 'Kickoff call' })).json();
  assert.deepEqual([named.path, named.tie], ['Acme Co/Kickoff call.md', 'client']);
  assert.equal((await call('POST', '/v1/workflows/meeting', {})).statusCode, 400);
  assert.equal((await call('POST', '/v1/workflows/meeting', { client: other.slug, project: project.id })).statusCode, 400);
  assert.equal((await call('POST', '/v1/workflows/meeting', { client: 'acme-co', date: 'tomorrow' })).statusCode, 400);
});

test('a note is renamed in its folder, keeps its task, and a name another note has is refused', async () => {
  const { store, client, project, call } = await setup();
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'linear', external_id: 'SDC-19', title: 'Notes', state: 'open' }, { quiet: true });
  const note = (await call('POST', '/v1/notes/pm', { title: 'Untitled', task: 1 })).json();
  await call('POST', '/v1/notes/pm', { title: 'Kickoff', project: project.id });
  const renamed = (await call('PUT', `/v1/notes/pm/${note.id}`, { name: 'Call with Dana', base_version: 1 })).json();
  assert.deepEqual([renamed.path, renamed.tie, renamed.version], ['Acme Co/Site rebuild/SDC-19 Call with Dana.md', 'task', 2]);
  assert.equal((await call('PUT', `/v1/notes/pm/${note.id}`, { name: 'Kick/off' })).json().path, 'Acme Co/Site rebuild/SDC-19 Kick-off.md');
  assert.equal((await call('PUT', `/v1/notes/pm/${renamed.id}`, { name: '   ' })).statusCode, 400);
  const other = (await call('POST', '/v1/notes/pm', { title: 'Scratch' })).json();
  assert.equal((await call('PUT', `/v1/notes/pm/${other.id}`, { name: 'scratch' })).json().path, 'scratch.md');
  const second = (await call('POST', '/v1/notes/pm', { title: 'Ideas' })).json();
  assert.equal((await call('PUT', `/v1/notes/pm/${second.id}`, { name: 'SCRATCH' })).statusCode, 409);
});

test('a file the Mac moved to another folder is tied by its new folders, one renamed in place keeps its ties', async () => {
  const { project, call } = await setup();
  const note = (await call('POST', '/v1/notes/pm', { title: 'Plan', project: project.id })).json();
  const renamed = (await call('PUT', `/v1/notes/pm/${note.id}`, { path: 'Acme Co/Site rebuild/Roadmap.md', place: true })).json();
  assert.deepEqual([renamed.tie, renamed.project.id], ['project', project.id]);
  const moved = (await call('PUT', `/v1/notes/pm/${note.id}`, { path: 'Acme Co/Roadmap.md', place: true })).json();
  assert.deepEqual([moved.tie, moved.project, moved.client.slug], ['client', null, 'acme-co']);
  const away = (await call('PUT', `/v1/notes/pm/${note.id}`, { path: 'Roadmap.md', place: true })).json();
  assert.equal(away.tie, 'none');
});

test('a deleted note is listed for 30 days and comes back where it was', async () => {
  const { project, call } = await setup();
  const note = (await call('POST', '/v1/notes/pm', { title: 'Kickoff', content: '# Kickoff\n\n- call Dana', project: project.id })).json();
  await call('POST', '/v1/notes/pm', { title: 'Keeper', project: project.id });
  assert.equal((await call('DELETE', `/v1/notes/pm/${note.id}`)).statusCode, 204);
  const deleted = (await call('GET', '/v1/notes/pm?deleted=only')).json();
  assert.deepEqual(deleted.map((item) => item.id), [note.id]);
  assert.equal((await call('GET', `/v1/notes/pm/${note.id}`)).statusCode, 404);
  const back = await call('POST', `/v1/notes/pm/${note.id}/restore`);
  assert.deepEqual([back.statusCode, back.json().path, back.json().content, back.json().deleted], [200, note.path, '# Kickoff\n\n- call Dana', false]);
  assert.equal((await call('GET', '/v1/notes/pm?deleted=only')).json().length, 0);
  assert.equal((await call('GET', '/v1/notes/pm')).json().length, 2);
  // Restoring a note that is not deleted changes nothing.
  assert.equal((await call('POST', `/v1/notes/pm/${note.id}/restore`)).json().version, back.json().version);
  assert.equal((await call('POST', '/v1/notes/pm/999/restore')).statusCode, 404);
});

test('the list shows a snippet, finds words in a note\'s text or client, and pages', async () => {
  const { project, call } = await setup();
  await call('POST', '/v1/notes/pm', { title: 'Kickoff', content: '# Kickoff\n\nWe agreed the **launch** is in March.\n\n- [ ] Send Dana the quote', project: project.id });
  await call('POST', '/v1/notes/pm', { title: 'Ideas', content: '# Ideas\n\nSomething else' });
  const all = (await call('GET', '/v1/notes/pm')).json();
  assert.deepEqual([all[1].snippet, all[1].content], ['We agreed the launch is in March. · Send Dana the quote', undefined]);
  const found = (await call('GET', '/v1/notes/pm?q=DANA')).json();
  assert.deepEqual(found.map((note) => [note.title, note.snippet]), [['Kickoff', 'Send Dana the quote']]);
  assert.equal((await call('GET', '/v1/notes/pm?q=acme')).json().length, 1);
  assert.equal((await call('GET', '/v1/notes/pm?limit=1')).json().length, 1);
  assert.deepEqual((await call('GET', '/v1/notes/pm?limit=1&offset=1')).json().map((note) => note.title), ['Kickoff']);
  assert.match(noteSnippet(`# T\n\n${'word '.repeat(10)}needle ${'word '.repeat(60)}`, 'needle'), /^…?.*needle .*…$/);
});

test('the agent says which files it left out of a sync, and the list shows them', async () => {
  const { call } = await setup();
  await call('POST', '/v1/notes/sync/report', { ok: true, host: 'mac', summary: 'Notes: 1 not synced.', synced: {}, skipped: [{ path: "What's next?.md", reason: 'A note path is a relative .md file' }, { path: '' }] });
  assert.deepEqual((await call('GET', '/v1/notes/sync')).json().last.skipped, [{ path: "What's next?.md", reason: 'A note path is a relative .md file' }]);
});

test('a note says how many of its checklist boxes are ticked', async () => {
  assert.equal(checkCounts('# Plain\n\nNo boxes'), null);
  assert.deepEqual(checkCounts('- [x] a\n- [ ] b\n  * [X] c\n+ [ ] d\n- [ ] e'), { done: 2, total: 5 });
  const { call } = await setup();
  const made = (await call('POST', '/v1/notes/pm', { title: 'Plan', content: '# Plan\n\n- [x] a\n- [ ] b\n- [ ] c' })).json();
  assert.deepEqual(made.checks, { done: 1, total: 3 });
  assert.deepEqual((await call('GET', '/v1/notes/pm')).json()[0].checks, { done: 1, total: 3 });
  const plain = (await call('POST', '/v1/notes/pm', { title: 'Plain', content: '# Plain' })).json();
  assert.equal(plain.checks, null);
});

test('a conflict copy shows the note it came from, and is settled by keeping one of the two', async () => {
  assert.equal(conflictOriginalPath('Acme Co/Kickoff (conflict 2026-12-09 2).md'), 'Acme Co/Kickoff.md');
  const { call } = await setup();
  const original = (await call('POST', '/v1/notes/pm', { path: 'Kickoff.md', content: '# Kickoff\n\npm version' })).json();
  const copy = (await call('POST', '/v1/notes/pm', { path: 'Kickoff (conflict 2026-12-09).md', content: '# Kickoff\n\nMac version' })).json();
  const shown = (await call('GET', `/v1/notes/pm/${copy.id}`)).json();
  assert.deepEqual([shown.conflict_copy, shown.conflict_of.id, shown.conflict_of.content], [true, original.id, '# Kickoff\n\npm version']);
  assert.equal((await call('GET', `/v1/notes/pm/${original.id}`)).json().conflict_of, undefined);
  assert.equal((await call('POST', `/v1/notes/pm/${original.id}/resolve-conflict`, { keep: 'copy' })).statusCode, 400);
  assert.equal((await call('POST', `/v1/notes/pm/${copy.id}/resolve-conflict`, { keep: 'both' })).statusCode, 400);
  const kept = await call('POST', `/v1/notes/pm/${copy.id}/resolve-conflict`, { keep: 'copy' });
  assert.deepEqual([kept.statusCode, kept.json().id, kept.json().content, kept.json().version], [200, original.id, '# Kickoff\n\nMac version', 2]);
  assert.equal((await call('GET', `/v1/notes/pm/${copy.id}`)).statusCode, 404);

  // Keeping the original just drops the copy.
  const again = (await call('POST', '/v1/notes/pm', { path: 'Kickoff (conflict 2026-12-10).md', content: 'Another' })).json();
  const left = await call('POST', `/v1/notes/pm/${again.id}/resolve-conflict`, { keep: 'original' });
  assert.deepEqual([left.json().content, left.json().version], ['# Kickoff\n\nMac version', 2]);
  assert.equal((await call('GET', `/v1/notes/pm/${again.id}`)).statusCode, 404);

  // With the original gone, the copy becomes the note.
  const orphan = (await call('POST', '/v1/notes/pm', { path: 'Gone (conflict 2026-12-09).md', content: '# Gone' })).json();
  assert.equal((await call('POST', `/v1/notes/pm/${orphan.id}/resolve-conflict`, { keep: 'original' })).statusCode, 409);
  const promoted = (await call('POST', `/v1/notes/pm/${orphan.id}/resolve-conflict`, { keep: 'copy' })).json();
  assert.deepEqual([promoted.id, promoted.path, promoted.conflict_copy], [orphan.id, 'Gone.md', false]);
});

test('a deleted note keeps its path: a conflict copy revives it, and a rename onto it is refused with a name that is free', async () => {
  const { call } = await setup();
  const original = (await call('POST', '/v1/notes/pm', { path: 'Plan.md', content: 'old' })).json();
  assert.equal((await call('DELETE', `/v1/notes/pm/${original.id}`)).statusCode, 204);
  const copy = (await call('POST', '/v1/notes/pm', { path: 'Plan (conflict 2026-12-10).md', content: 'from the Mac' })).json();
  const revived = await call('POST', `/v1/notes/pm/${copy.id}/resolve-conflict`, { keep: 'copy' });
  assert.deepEqual([revived.statusCode, revived.json().id, revived.json().path, revived.json().content], [200, original.id, 'Plan.md', 'from the Mac']);
  assert.equal((await call('GET', `/v1/notes/pm/${copy.id}`)).statusCode, 404);
  // A name another, deleted note holds is taken: it is a 409 with the right reason, and a retie picks a free name instead of a 500.
  const other = (await call('POST', '/v1/notes/pm', { path: 'Other.md', content: 'x' })).json();
  const gone = (await call('POST', '/v1/notes/pm', { path: 'Gone.md', content: 'y' })).json();
  await call('DELETE', `/v1/notes/pm/${gone.id}`);
  assert.equal((await call('PUT', `/v1/notes/pm/${other.id}`, { name: 'Gone' })).statusCode, 409);
});
