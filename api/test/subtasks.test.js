import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { addParents } from '../src/sources/github.js';
import { fetchTargetTasks } from '../src/sources/clickup.js';
import { mapIssue } from '../src/sources/linear.js';
import { MemoryStore } from '../test-support/memory-store.js';

test('ClickUp: subtasks name their parent, and parents pm did not read are looked up for their title', async () => {
  const fetch = async (url) => {
    const ok = (body) => ({ ok: true, json: async () => body });
    if (url.endsWith('/list/5')) return ok({ id: '5', name: 'Build' });
    if (url.endsWith('/task/elsewhere')) return ok({ id: 'elsewhere', name: 'Big epic' });
    return ok({ last_page: true, tasks: [
      { id: 'p', name: 'Parent', status: { type: 'open' } },
      { id: 'c', name: 'Child', parent: 'p', status: { type: 'open' } },
      { id: 'o', name: 'Orphan', parent: 'elsewhere', status: { type: 'open' } }
    ] });
  };
  const { tasks } = await fetchTargetTasks([{ kind: 'list', id: '5' }], { token: 'pk', fetch });
  assert.deepEqual(tasks.map((task) => [task.title, task.parent_external_id, task.parent_title]), [
    ['Parent', null, undefined], ['Child', 'p', 'Parent'], ['Orphan', 'elsewhere', 'Big epic']
  ]);
});

test('Linear and GitHub: parents come from the issue, including from another repository', async () => {
  const linear = mapIssue({ identifier: 'ENG-2', title: 'x', state: { type: 'unstarted' }, parent: { identifier: 'ENG-1', title: 'Epic' } });
  assert.deepEqual([linear.parent_external_id, linear.parent_title], ['ENG-1', 'Epic']);
  const tasks = [{ kind: 'issue', number: 3 }, { kind: 'issue', number: 4 }, { kind: 'pr', number: 5 }];
  let sent;
  const fetch = async (url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, json: async () => ({ data: { repository: {
      i3: { parent: { number: 1, title: 'Epic', repository: { nameWithOwner: 'Acme/App' } } },
      i4: { parent: { number: 9, title: 'Roadmap', repository: { nameWithOwner: 'acme/planning' } } }
    } } }) };
  };
  await addParents('acme/app', tasks, { token: 't', fetch });
  assert.doesNotMatch(sent.query, /i5:/);
  assert.deepEqual(tasks.map((task) => [task.parent_external_id, task.parent_title]), [['acme/app#1', 'Epic'], ['acme/planning#9', 'Roadmap'], [undefined, undefined]]);
  // A failing lookup leaves parents out rather than failing the sync.
  await addParents('acme/app', [{ kind: 'issue', number: 3 }], { token: 't', fetch: async () => { throw new Error('offline'); } });
});

test('a task carries its parent and subtasks, and the prompt lists the subtasks', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, project_id: null, source: 'linear', scope: 'linear:project:1', seen_at: 'z' };
  await store.upsertTask({ ...base, external_id: 'ENG-2', title: 'Child', state: 'open', parent_external_id: 'ENG-1', parent_title: 'Epic' });
  await store.upsertTask({ ...base, external_id: 'ENG-1', title: 'Epic', state: 'open' });
  await store.upsertTask({ ...base, external_id: 'ENG-3', title: 'Done child', state: 'done', parent_external_id: 'ENG-1' });
  const app = createApp({ store, apiAccessToken: 't', settings: {} });
  const parent = (await inject(app, { url: '/v1/tasks/2', headers: { authorization: 'Bearer t' } })).json();
  assert.equal(parent.subtask_count, 1);
  assert.deepEqual(parent.subtasks.map((task) => task.title), ['Child', 'Done child']);
  assert.match(parent.prompt, /## Subtasks\n\n- \[ \] Child\n- \[x\] Done child/);
  const child = (await inject(app, { url: '/v1/tasks/1', headers: { authorization: 'Bearer t' } })).json();
  assert.deepEqual([child.parent_id, child.parent_title], [2, 'Epic']);
  assert.match(child.prompt, /Part of: Epic \(ENG-1\)/);
});

test('Linear: an issue made by a recurring template is marked recurring, with the template name', () => {
  const made = mapIssue({ identifier: 'ENG-3', title: 'Monthly report', state: { type: 'unstarted' }, recurringIssueTemplate: { name: 'Monthly report' } });
  assert.deepEqual([made.recurring, made.recurring_label], [true, 'Monthly report']);
  const plain = mapIssue({ identifier: 'ENG-4', title: 'One-off', state: { type: 'unstarted' }, recurringIssueTemplate: null });
  assert.deepEqual([plain.recurring, plain.recurring_label], [false, null]);
});

test('Linear: an issue says which open issues block it', () => {
  const blocked = mapIssue({
    identifier: 'ENG-5', title: 'Ship it', state: { type: 'unstarted' },
    inverseRelations: { nodes: [
      { type: 'blocks', issue: { identifier: 'ENG-1', title: 'Build it', state: { type: 'started' } } },
      { type: 'blocks', issue: { identifier: 'ENG-2', title: 'Already done', state: { type: 'completed' } } },
      { type: 'related', issue: { identifier: 'ENG-3', title: 'Nearby', state: { type: 'started' } } }
    ] }
  });
  assert.deepEqual(blocked.blocked_by, [{ id: 'ENG-1', title: 'Build it' }]);
  assert.deepEqual(mapIssue({ identifier: 'ENG-6', title: 'Free', state: { type: 'unstarted' } }).blocked_by, []);
});
