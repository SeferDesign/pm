import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpHttpHandler } from '../src/http.js';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('HTTP MCP forwards the caller bearer token to the API', async () => {
  const upstreamRequests = [];
  const upstream = http.createServer((req, res) => {
    upstreamRequests.push({ url: req.url, authorization: req.headers.authorization, ...(req.headers['x-pm-no-run'] && { noRun: true }) });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify([{ id: 1 }]));
  });
  const upstreamPort = await listen(upstream);

  const app = express();
  app.use(express.json());
  app.use('/v1/mcp', createMcpHttpHandler({
    apiUrl: `http://127.0.0.1:${upstreamPort}/v1`
  }));
  const appServer = http.createServer(app);
  const appPort = await listen(appServer);
  const endpoint = new URL(`http://127.0.0.1:${appPort}/v1/mcp`);

  try {
    assert.equal((await fetch(endpoint, { method: 'POST' })).status, 401);
    assert.equal((await fetch(endpoint, { method: 'GET' })).status, 405);

    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: 'Bearer caller-key' } }
    }));

    const tools = await client.listTools();
    const toolNames = tools.tools.map((tool) => tool.name);
    for (const name of ['list_tasks', 'update_task', 'start_task_thread']) assert.ok(toolNames.includes(name), name);
    assert.ok(!toolNames.some((name) => name.startsWith('pm_api_')), 'there are no generic tools');

    const result = await client.callTool({ name: 'get_task', arguments: { id: 1 } });
    assert.deepEqual(JSON.parse(result.content[0].text), [{ id: 1 }]);
    assert.deepEqual(upstreamRequests, [{ url: '/v1/tasks/1', authorization: 'Bearer caller-key' }]);
    await client.close();

    // A caller that gave up Run keeps that for what is asked on its behalf.
    const limited = new Client({ name: 'test', version: '1.0.0' });
    await limited.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: 'Bearer caller-key', 'X-PM-No-Run': '1' } } }));
    await limited.callTool({ name: 'get_task', arguments: { id: 1 } });
    assert.equal(upstreamRequests.at(-1).noRun, true);
    await limited.close();
  } finally {
    appServer.close();
    upstream.close();
  }
});

test('HTTP MCP tells a caller without a token where to find the OAuth sign-in details', async () => {
  const app = express();
  app.use('/v1/mcp', createMcpHttpHandler({ apiUrl: 'http://127.0.0.1:1/v1', resourceMetadataUrl: () => 'https://api.example.test/.well-known/oauth-protected-resource/v1/mcp' }));
  const server = http.createServer(app);
  const port = await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/mcp`, { method: 'POST' });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer resource_metadata="https://api.example.test/.well-known/oauth-protected-resource/v1/mcp"');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
