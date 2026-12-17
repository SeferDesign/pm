import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { researchComment, researchPrompt } from '../src/research.js';
import { mentionLine } from '../src/comments.js';

const auth = { authorization: 'Bearer t' };
const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });

async function setup(source, task, settings, fetchFor) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source, scope: `${source}:project:1`, state: 'open', seen_at: 'z', title: 'Research best open source CRMs', ...task });
  const calls = [];
  const app = createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), fetch: async (url, options = {}) => {
    const call = { url, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null };
    calls.push(call);
    return fetchFor(call);
  } });
  const post = (url, payload) => inject(app, { method: 'POST', url: `/v1${url}`, headers: auth, payload });
  return { store, calls, post, app };
}

const github = (call) => {
  if (call.url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob' });
  if (call.method === 'POST' && call.url.endsWith('/comments')) return ok({ id: 3, body: call.body.body, user: { login: 'rob' }, created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', html_url: 'https://github.com/acme/app/issues/7#issuecomment-3' });
  return ok({});
};

test('research is queued for the agent without a repository, and finishing it comments on the task mentioning you', async () => {
  const { store, calls, post } = await setup('github', { external_id: 'acme/app#7', kind: 'issue' }, { githubToken: 'gh' }, github);
  const queued = await post('/launches', { task_id: 1, action: 'research' });
  assert.equal(queued.statusCode, 201);
  const launch = queued.json().launch;
  assert.equal(launch.action, 'research');
  assert.match(launch.options.prompt, /Research best open source CRMs/);
  assert.match(launch.options.prompt, /not a coding task/);
  // Asking twice while it runs is told so, not queued again.
  assert.equal((await post('/launches', { task_id: 1, action: 'research' })).statusCode, 409);
  const claim = (await post('/launches/claim', { host: 'mac' })).json();
  assert.equal(claim.launch.id, launch.id);
  const finished = await post(`/launches/${launch.id}/finish`, { ok: true, message: 'The agent replied', output: { status: 'completed', reply: '## Summary\nTry Twenty CRM.' } });
  assert.equal(finished.json().status, 'done');
  assert.match(finished.json().message, /^Posted the research on acme\/app#7/);
  const comment = calls.find((call) => call.method === 'POST' && call.url.endsWith('/issues/7/comments'));
  assert.match(comment.body.body, /^@rob\n\nThe AI finished researching this task\./);
  assert.match(comment.body.body, /Try Twenty CRM\./);
  // The task is In Review: GitHub has no such status, so pm marks it.
  assert.equal((await store.getTask(1)).hold, 'in_review');
  assert.equal(finished.json().output.reply, '## Summary\nTry Twenty CRM.');
});

test('a research that could not be posted, or found nothing, fails the launch and keeps the answer', async () => {
  const refused = await setup('github', { external_id: 'acme/app#7', kind: 'issue' }, { githubToken: 'gh' }, (call) => (call.method === 'POST' ? { ok: false, status: 403, json: async () => ({ message: 'Forbidden' }) } : github(call)));
  const launch = (await refused.post('/launches', { task_id: 1, action: 'research' })).json().launch;
  const failed = (await refused.post(`/launches/${launch.id}/finish`, { ok: true, output: { reply: 'Findings' } })).json();
  assert.deepEqual([failed.status, failed.output.reply], ['failed', 'Findings']);
  assert.match(failed.message, /the comment was not posted/);
  assert.equal((await refused.store.getTask(1)).hold ?? null, null);
  // Empty is a failure too; and one the agent itself reports failed says why.
  const second = (await refused.post('/launches', { task_id: 1, action: 'research' })).json().launch;
  assert.equal((await refused.post(`/launches/${second.id}/finish`, { ok: true, output: { reply: '  ' } })).json().message, 'The AI did not write anything');
  const third = (await refused.post('/launches', { task_id: 1, action: 'research' })).json().launch;
  const agent = (await refused.post(`/launches/${third.id}/finish`, { ok: false, message: 'Not logged in' })).json();
  assert.deepEqual([agent.status, agent.message], ['failed', 'Not logged in']);
});

test('research needs a task that is open and a source pm can comment on', async () => {
  const jira = await setup('jira', { external_id: 'APP-9' }, { tokenKey: 'test-key' }, () => ok({}));
  const refused = await jira.post('/launches', { task_id: 1, action: 'research' });
  assert.deepEqual([refused.statusCode, refused.json().error], [409, "pm can't comment on Jira tasks, so it could not report back there"]);
  const closed = await setup('github', { external_id: 'acme/app#7', kind: 'issue', state: 'done' }, { githubToken: 'gh' }, github);
  assert.equal((await closed.post('/launches', { task_id: 1, action: 'research' })).statusCode, 409);
  assert.equal((await closed.post('/launches', { action: 'research' })).statusCode, 400);
});

test('each source is mentioned its own way', async () => {
  assert.equal(mentionLine('github', { login: 'rob' }), '@rob\n\n');
  assert.equal(mentionLine('linear', { login: 'rob', url: 'https://linear.app/x/profiles/rob' }), '[@rob](https://linear.app/x/profiles/rob)\n\n');
  assert.equal(mentionLine('linear', { login: 'rob' }), '@rob\n\n');
  assert.equal(mentionLine('github', null), '');
  const clickup = await setup('clickup', { external_id: 'abc' }, { clickupToken: 'pk_1' }, (call) => {
    if (call.url.endsWith('/user')) return ok({ user: { id: 42, username: 'rob' } });
    return ok({ id: 9, date: '1767312000000' });
  });
  const launch = (await clickup.post('/launches', { task_id: 1, action: 'research' })).json().launch;
  await clickup.post(`/launches/${launch.id}/finish`, { ok: true, output: { reply: 'Findings' } });
  const comment = clickup.calls.find((call) => call.method === 'POST' && call.url.endsWith('/comment'));
  assert.deepEqual(comment.body.comment[0], { type: 'tag', user: { id: 42 } });
  assert.match(comment.body.comment[1].text, /Findings$/);
});

test('the prompt is the task as a document, with how to answer it', () => {
  const prompt = researchPrompt({ title: 'Compare vendors', source: 'linear', external_id: 'ENG-1', body: 'Pick two.' });
  assert.match(prompt, /^> Do this task for me\./);
  assert.match(prompt, /# Compare vendors/);
  assert.match(prompt, /Pick two\./);
  assert.match(researchComment('  Answer  '), /found:\n\n---\n\nAnswer$/);
});

test('each agent type has its own default app: the account sets it, a project can override it, and it is carried on the launch', async () => {
  const { store, post, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue' }, { githubToken: 'gh' }, github);
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  const settings = (await call('GET', '/settings')).json();
  assert.deepEqual([settings.agent_app, settings.research_app, settings.research_apps], ['t3', 'claude', ['claude']]);
  assert.equal((await call('PATCH', '/settings', { research_app: 'codex' })).statusCode, 400);
  assert.equal((await call('PATCH', '/settings', { research_app: 'claude' })).json().research_app, 'claude');
  assert.equal((await call('PATCH', '/projects/1', { research_app: 'nope' })).statusCode, 400);
  assert.equal((await call('PATCH', '/projects/1', { research_app: 'claude' })).statusCode, 200);
  assert.equal((await store.getProject(1)).research_app, 'claude');
  assert.equal((await call('GET', '/tasks/1')).json().research_app, 'claude');
  const queued = (await post('/launches', { task_id: 1, action: 'research' })).json().launch;
  assert.equal(queued.options.app, 'claude');
  await post(`/launches/${queued.id}/finish`, { ok: false, message: 'x' });
  assert.equal((await post('/launches', { task_id: 1, action: 'research', app: 'codex' })).statusCode, 400);
});

test('a task and a project remember which type of agent was last started on them, for the button offered first', async () => {
  const { store, post, app } = await setup('github', { external_id: 'acme/app#7', kind: 'issue' }, { githubToken: 'gh' }, github);
  const get = async (url) => (await inject(app, { method: 'GET', url: `/v1${url}`, headers: auth })).json();
  assert.equal((await get('/tasks/1')).last_agent_type, null);
  assert.equal((await get('/projects')).find((project) => project.id === 1).last_agent_type, null);
  const queued = (await post('/launches', { task_id: 1, action: 'research' })).json().launch;
  await post(`/launches/${queued.id}/finish`, { ok: false, message: 'x' });
  assert.equal((await get('/tasks/1')).last_agent_type, 'research');
  assert.equal((await get('/projects')).find((project) => project.id === 1).last_agent_type, 'research');
  // A later coding launch is what is remembered next.
  await store.createLaunch({ taskId: 1, projectId: 1, action: 'claude', title: 'x' });
  assert.equal((await get('/tasks/1')).last_agent_type, 'coding');
  assert.equal((await get('/projects')).find((project) => project.id === 1).last_agent_type, 'coding');
});
