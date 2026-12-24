import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../src/server.js';
import { tools, toolsFor } from '../src/tools.js';

// An MCP client wired straight to the server, with a fake API that records what the tools ask of it.
async function connect({ scopes, reply = () => ({ status: 200, body: { ok: true } }) } = {}) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url: new URL(url), method: options.method, body: options.body === undefined ? undefined : JSON.parse(options.body) });
    const { status, body } = reply(requests.at(-1));
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const server = createMcpServer({ apiUrl: 'https://api.example.test/v1', token: 'secret', scopes, fetchImpl });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, requests, close: () => client.close() };
}

const names = async (client) => (await client.listTools()).tools.map((tool) => tool.name);

test('every tool is named once, described, and annotated for what it does', () => {
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
  for (const tool of tools) {
    assert.match(tool.name, /^[a-z_]+$/);
    assert.ok(tool.description.length > 30, `${tool.name} needs a real description`);
    assert.ok(tool.title);
    assert.ok(['read', 'write', 'run'].includes(tool.access));
    // The annotation must agree with the access, or a client would auto-approve a write.
    assert.equal(tool.annotations.readOnlyHint, tool.access === 'read', tool.name);
    if (tool.access !== 'read') assert.equal(typeof tool.annotations.destructiveHint, 'boolean', tool.name);
  }
  assert.ok(tools.filter((tool) => tool.access === 'read').every((tool) => tool.request({}).method === undefined), 'reads are GETs');
});

test('what reaches outside pm (a source, a calendar, GitHub, the Mac) is flagged open-world so a client asks first', () => {
  for (const name of ['update_task', 'update_tasks', 'create_task', 'start_task_thread', 'rerun_pull_request_checks', 'lock_plan', 'unlock_plan']) {
    assert.equal(tools.find((tool) => tool.name === name).annotations.openWorldHint, true, name);
  }
});

test('a full-access connection sees every tool, and a read-only one only the read tools', async () => {
  const full = await connect({ scopes: ['read', 'write', 'email', 'run'] });
  assert.equal((await names(full.client)).length, tools.length);
  await full.close();

  const readOnly = await connect({ scopes: ['read'] });
  const readNames = await names(readOnly.client);
  assert.deepEqual(readNames.sort(), toolsFor(['read']).map((tool) => tool.name).sort());
  for (const write of ['update_task', 'update_tasks', 'create_task', 'start_task_thread', 'lock_plan', 'sync']) assert.ok(!readNames.includes(write), write);
  assert.ok(readNames.includes('list_tasks') && readNames.includes('get_pull_request'));
  await readOnly.close();
});

test('tools call the API the way a person would: paths, filters and bodies', async () => {
  const { client, requests, close } = await connect();
  await client.callTool({ name: 'list_tasks', arguments: { client: 'acme', source: 'jira', focus: true, limit: 5 } });
  assert.equal(requests[0].url.pathname, '/v1/tasks');
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), { client: 'acme', source: 'jira', state: 'open', focus: 'true', limit: '5' });

  await client.callTool({ name: 'update_task', arguments: { id: 12, status: 'done', planned_for: null } });
  assert.deepEqual([requests[1].method, requests[1].url.pathname, requests[1].body], ['PATCH', '/v1/tasks/12', { status: 'done', planned_for: null }]);
  await client.callTool({ name: 'update_task', arguments: { id: 12, due_date: '2026-12-24' } });
  assert.deepEqual(requests[2].body, { due_date: '2026-12-24' });

  await client.callTool({ name: 'start_task_thread', arguments: { id: 12, followup: 'fix_ci' } });
  assert.deepEqual([requests[3].method, requests[3].url.pathname, requests[3].body], ['POST', '/v1/launches', { action: 'agent', task_id: 12, followup: 'fix_ci' }]);

  await client.callTool({ name: 'get_pull_request_followup_prompt', arguments: { id: 12, kind: 'address_review' } });
  assert.equal(`${requests[4].url.pathname}?${requests[4].url.searchParams}`, '/v1/tasks/12/pull-request/prompt?kind=address_review');

  await client.callTool({ name: 'get_client', arguments: { client: 'a b/c' } });
  assert.equal(requests[5].url.pathname, '/v1/clients/a%20b%2Fc');

  await client.callTool({ name: 'update_task', arguments: { id: 12, priority: 'high' } });
  assert.deepEqual(requests[6].body, { priority: 'high' });
  await client.callTool({ name: 'update_task', arguments: { id: 12, priority: null } });
  assert.deepEqual(requests[7].body, { priority: null });

  await client.callTool({ name: 'update_tasks', arguments: { ids: [1, 2], action: 'plan', planned_for: '2026-12-21' } });
  assert.deepEqual([requests[8].method, requests[8].url.pathname, requests[8].body], ['POST', '/v1/tasks/batch', { ids: [1, 2], action: 'plan', planned_for: '2026-12-21' }]);
  await client.callTool({ name: 'update_tasks', arguments: { ids: [3], action: 'priority', priority: 'high' } });
  assert.deepEqual(requests[9].body, { ids: [3], action: 'priority', priority: 'high' });
  await close();
});

test('a size estimate goes to the API in minutes, null clears it, and a made-up size is refused', async () => {
  const { client, requests, close } = await connect();
  await client.callTool({ name: 'create_task', arguments: { project: 'site', title: 'Copy', estimate_minutes: 120 } });
  assert.deepEqual([requests[0].method, requests[0].url.pathname, requests[0].body.estimate_minutes], ['POST', '/v1/tasks', 120]);
  await client.callTool({ name: 'update_task', arguments: { id: 12, estimate_minutes: 45 } });
  assert.deepEqual(requests[1].body, { estimate_minutes: 45 });
  await client.callTool({ name: 'update_task', arguments: { id: 12, estimate_minutes: null } });
  assert.deepEqual(requests[2].body, { estimate_minutes: null });
  const refused = await client.callTool({ name: 'update_task', arguments: { id: 12, estimate_minutes: 0 } });
  assert.equal(refused.isError, true);
  assert.equal(requests.length, 3);
  await close();
});

test('bad input is refused before it reaches the API, and an API error comes back as a tool error', async () => {
  const { client, requests, close } = await connect({ reply: () => ({ status: 403, body: { error: 'This credential only has read access', code: 'insufficient_scope' } }) });
  const refused = await client.callTool({ name: 'update_task', arguments: { id: 1, status: 'finished' } });
  assert.equal(refused.isError, true);
  assert.equal(requests.length, 0);
  const denied = await client.callTool({ name: 'update_task', arguments: { id: 1, focus: true } });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /pm API error \(HTTP 403\).*only has read access.*connect it again/);
  await close();
});
