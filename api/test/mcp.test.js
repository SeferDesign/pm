import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import inject from 'light-my-request';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

// A real pm API on a real port, whose MCP endpoint calls back into itself, as it does in production.
async function serve() {
  const store = new MemoryStore();
  await store.createClient({ slug: 'acme', name: 'Acme' });
  const probe = http.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const app = createApp({ store, apiAccessToken: 'secret-key', settings: {}, publicAppUrl: 'https://pm.example.test', publicApiUrl: 'https://api.example.test', mcpApiUrl: `http://127.0.0.1:${port}/v1` });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { app, port, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('an MCP client signs in with the key and works the same pm API, tool by tool', async () => {
  const { port, close } = await serve();
  const endpoint = new URL(`http://127.0.0.1:${port}/v1/mcp`);
  try {
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: 'Bearer secret-key' } } }));
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    for (const name of ['list_tasks', 'get_pull_request', 'update_task', 'lock_plan']) assert.ok(names.includes(name), name);
    const clients = await client.callTool({ name: 'list_clients', arguments: {} });
    assert.deepEqual(JSON.parse(clients.content[0].text).map((item) => item.slug), ['acme']);
    // The API's own answers come through as tool errors.
    const missing = await client.callTool({ name: 'get_task', arguments: { id: 99 } });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /Task not found/);
    await client.close();

    // Without a key, the endpoint says where to learn how to sign in.
    const refused = await fetch(endpoint, { method: 'POST' });
    assert.equal(refused.status, 401);
    assert.equal(refused.headers.get('www-authenticate'), 'Bearer resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/v1/mcp"');
  } finally {
    await close();
  }
});

test('the MCP endpoint is advertised for OAuth sign-in as a protected resource of this API', async () => {
  const { app, close } = await serve();
  try {
    const resource = (await inject(app, { url: '/.well-known/oauth-protected-resource/v1/mcp' })).json();
    assert.deepEqual([resource.resource, resource.authorization_servers, resource.scopes_supported.includes('write')], ['https://api.example.test/v1/mcp', ['https://api.example.test'], true]);
    const server = (await inject(app, { url: '/.well-known/oauth-authorization-server' })).json();
    assert.equal(server.registration_endpoint, 'https://api.example.test/v1/oauth/register');
  } finally {
    await close();
  }
});
