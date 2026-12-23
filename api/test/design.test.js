import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { cleanDesignTools, designPrompt, serverKey } from '../src/design.js';
import { isAiComment, researchComment } from '../src/research.js';

const auth = { authorization: 'Bearer t' };
const ok = (body, status = 200) => ({ ok: true, status, json: async () => body });

async function setup(source = 'github') {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source, scope: `${source}:project:1`, state: 'open', seen_at: 'z', title: 'Design the pricing page', external_id: 'acme/app#7', kind: 'issue' });
  const app = createApp({ store, apiAccessToken: 't', settings: { githubToken: 'gh' }, sync: async () => ({}), fetch: async (url, options = {}) => {
    if (url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob' });
    if (options.method === 'POST' && url.endsWith('/comments')) return ok({ id: 3, body: JSON.parse(options.body).body, user: { login: 'rob' }, created_at: '2026-01-03T00:00:00Z', updated_at: '2026-01-03T00:00:00Z', html_url: 'https://github.com/acme/app/issues/7#issuecomment-3' });
    return ok({});
  } });
  const call = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  return { store, call };
}

test('design tools are connected in Settings as a list that is replaced whole, with defaults for Doop and Figma', async () => {
  const { call } = await setup();
  const before = (await call('GET', '/settings')).json();
  assert.deepEqual(before.design_tools, []);
  assert.deepEqual(before.design_tool_kinds, ['doop', 'figma', 'other']);
  const saved = (await call('PATCH', '/settings', { design_tools: [
    { kind: 'doop', name: '', url: 'http://localhost:3100/mcp', notes: 'Canvas "Marketing" is ours' },
    { kind: 'figma' },
    { kind: 'other', name: 'Penpot', server: 'penpot' }
  ] })).json().design_tools;
  assert.deepEqual(saved.map((tool) => [tool.kind, tool.name, tool.server]), [['doop', 'Doop', 'doop'], ['figma', 'Figma', 'claude.ai Figma'], ['other', 'Penpot', 'penpot']]);
  assert.ok(saved.every((tool) => tool.id));
  assert.equal((await call('GET', '/settings')).json().design_tools[0].url, 'http://localhost:3100/mcp');
  assert.equal((await call('PATCH', '/settings', { design_tools: [] })).json().design_tools.length, 0);
});

test('a design tool must make sense', () => {
  const id = () => 'x';
  assert.match(cleanDesignTools('no', id).error, /list/);
  assert.match(cleanDesignTools([{ kind: 'sketch' }], id).error, /kind/);
  assert.match(cleanDesignTools([{ kind: 'other' }], id).error, /needs a name/);
  assert.match(cleanDesignTools([{ kind: 'other', name: 'Penpot' }], id).error, /MCP server/);
  assert.match(cleanDesignTools([{ kind: 'doop', url: 'ftp://x' }], id).error, /http/);
  assert.match(cleanDesignTools([{ id: 'a', kind: 'doop' }, { id: 'a', kind: 'figma' }], id).error, /same id/);
  assert.match(cleanDesignTools(Array.from({ length: 13 }, (_, n) => ({ id: `t${n}`, kind: 'doop' })), id).error, /At most/);
  assert.equal(serverKey('claude.ai Figma'), 'claude_ai_Figma');
});

test('a design is queued with the connected tools, and finishing it comments on the task and is remembered as the last type', async () => {
  const { store, call } = await setup();
  assert.equal((await call('POST', '/launches', { task_id: 1, action: 'design' })).statusCode, 409);
  await call('PATCH', '/settings', { design_tools: [{ kind: 'doop', url: 'http://localhost:3100/mcp' }, { kind: 'figma' }] });
  assert.deepEqual((await call('GET', '/tasks/1')).json().design_tools.map((tool) => tool.name), ['Doop', 'Figma']);
  const queued = await call('POST', '/launches', { task_id: 1, action: 'design' });
  assert.equal(queued.statusCode, 201);
  const launch = queued.json().launch;
  assert.equal(launch.action, 'design');
  assert.deepEqual(launch.options.tools.map((tool) => tool.server), ['doop', 'claude.ai Figma']);
  assert.match(launch.options.prompt, /Do this design task for me/);
  assert.match(launch.options.prompt, /Address: http:\/\/localhost:3100\/mcp/);
  assert.match(launch.options.prompt, /# Design the pricing page/);
  assert.equal((await call('POST', '/launches', { task_id: 1, action: 'design' })).statusCode, 409);
  const finished = await call('POST', `/launches/${launch.id}/finish`, { ok: true, output: { reply: 'Made a [frame](https://doop.example/c/1).' } });
  assert.equal(finished.statusCode, 200);
  assert.match(finished.json().message, /^Posted the design work on acme\/app#7/);
  assert.equal((await call('GET', '/tasks/1')).json().last_agent_type, 'design');
  assert.equal((await call('GET', '/projects')).json().find((project) => project.id === 1).last_agent_type, 'design');
  assert.equal((await store.getLaunch(launch.id)).output.reply.startsWith('Made a'), true);
});

test('a reply on a design task goes on designing in the tools, until you ask for research instead (SDC-330)', async () => {
  const { store, call } = await setup('pm');
  await call('PATCH', '/settings', { design_tools: [{ kind: 'doop' }] });
  const finish = async (id) => {
    await call('POST', '/launches/claim', {});
    return call('POST', `/launches/${id}/finish`, { ok: true, output: { reply: 'Made a [frame](https://doop.example/c/1).' } });
  };
  const reply = async (body) => {
    const before = store.launches.length;
    assert.equal((await call('POST', '/tasks/1/comments', { body })).statusCode, 201);
    assert.equal(store.launches.length, before + 1);
    return store.launches.at(-1);
  };
  await finish((await call('POST', '/launches', { task_id: 1, action: 'design' })).json().launch.id);

  const changed = await reply('@ai Make the symbols bolder');
  assert.equal(changed.action, 'design');
  assert.deepEqual(changed.options.tools.map((tool) => tool.server), ['doop']);
  assert.equal(changed.options.question, 'Make the symbols bolder');
  assert.match(changed.options.prompt, /continuing a conversation on a design task/);
  assert.match(changed.options.prompt, /MCP server "doop"/);
  assert.match(changed.options.prompt, /https:\/\/doop\.example\/c\/1/);
  assert.match(changed.options.prompt, /## The message to answer now\n\nMake the symbols bolder/);
  assert.match((await finish(changed.id)).json().message, /^Posted the reply/);

  // Still a design conversation on the next round.
  const outline = await reply('@ai Now in outline');
  assert.equal(outline.action, 'design');
  await finish(outline.id);

  // Research started by hand: replies are on the web from there.
  await finish((await call('POST', '/launches', { task_id: 1, action: 'research' })).json().launch.id);
  assert.equal((await reply('@ai Which of these is most common?')).action, 'research');

  // No tool connected any more: the reply is still answered, on the web.
  await finish((await call('POST', '/launches', { task_id: 1, action: 'design' })).json().launch.id);
  await call('PATCH', '/settings', { design_tools: [] });
  assert.equal((await reply('@ai Thoughts?')).action, 'research');
});

test('design needs an open task whose source pm can comment on', async () => {
  const jira = await setup('jira');
  await jira.call('PATCH', '/settings', { design_tools: [{ kind: 'doop' }] });
  assert.equal((await jira.call('POST', '/launches', { task_id: 1, action: 'design' })).statusCode, 409);
  assert.equal((await jira.call('POST', '/launches', { action: 'design' })).statusCode, 400);
});

test('the design prompt lists the tools and keeps the owner notes fenced, and its comment is the AI\'s', () => {
  const prompt = designPrompt({ title: 'Logo', source: 'linear', external_id: 'ENG-1', body: 'Round.' }, [{ kind: 'other', name: 'Penpot', server: 'penpot', url: null, notes: 'Use ```the grid```' }]);
  assert.match(prompt, /^> Do this design task for me\./);
  assert.match(prompt, /\*\*Penpot\*\* \(a design tool; its tools are the MCP server "penpot"\)/);
  assert.match(prompt, / {2}````text\n {2}Use ```the grid```\n {2}````/);
  const comment = researchComment('A frame', { design: true });
  assert.match(comment, /^The AI finished the design work on this task\. Here is what it made:/);
  assert.equal(isAiComment(comment), true);
});

test('a research or design run shows on its task while it runs, with what it has done so far (SDC-286)', async () => {
  const { call } = await setup();
  await call('PATCH', '/settings', { design_tools: [{ kind: 'doop' }] });
  assert.deepEqual((await call('GET', '/tasks/1')).json().background_runs, []);
  const id = (await call('POST', '/launches', { task_id: 1, action: 'design' })).json().launch.id;
  // Queued: the page can say pm agent has not started it.
  let [run] = (await call('GET', '/tasks/1')).json().background_runs;
  assert.deepEqual({ id: run.id, action: run.action, status: run.status, steps: run.steps, reply: run.reply }, { id, action: 'design', status: 'queued', steps: [], reply: false });
  // Not running yet: progress is not taken.
  assert.equal((await call('POST', `/launches/${id}/progress`, { steps: ['Early'] })).json().steps, 0);
  await call('POST', '/launches/claim', {});
  assert.equal((await call('POST', `/launches/${id}/progress`, { steps: ['Searching the web: logos', '  ', 7, 'doop: create frame'] })).json().steps, 2);
  await call('POST', `/launches/${id}/progress`, { steps: ['x'.repeat(500)] });
  [run] = (await call('GET', '/tasks/1')).json().background_runs;
  assert.equal(run.status, 'running');
  assert.deepEqual((await call('GET', '/tasks/1/background-runs')).json()[0].steps, run.steps);
  assert.deepEqual(run.steps.map((step) => step.text.slice(0, 20)), ['Searching the web: l', 'doop: create frame', 'x'.repeat(20)]);
  assert.equal(run.steps[2].text.length, 200);
  assert.equal(JSON.stringify(run).includes('prompt'), false);
  // Forty lines are kept, the latest.
  await call('POST', `/launches/${id}/progress`, { steps: Array.from({ length: 45 }, (_, index) => `step ${index}`) });
  assert.equal((await call('GET', '/tasks/1')).json().background_runs[0].steps.length, 40);
  // Ended: what it did stays with it.
  await call('POST', `/launches/${id}/finish`, { ok: true, output: { reply: 'Made a frame.' } });
  [run] = (await call('GET', '/tasks/1')).json().background_runs;
  assert.equal(run.status, 'done');
  assert.equal(run.steps.length, 40);
  assert.equal((await call('POST', `/launches/${id}/progress`, { steps: ['Late'] })).json().steps, 40);
  assert.equal((await call('POST', `/launches/${id}/progress`, { steps: [] })).statusCode, 400);
  assert.equal((await call('POST', '/launches/999/progress', { steps: ['a'] })).statusCode, 404);
});
