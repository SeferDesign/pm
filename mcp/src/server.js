import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { formatResult, toolsFor } from './tools.js';

export function normalizeApiUrl(apiUrl) {
  const base = (apiUrl || 'http://localhost:3000/v1').replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(base);
  } catch {
    throw new Error('PM_API_URL must be an absolute http or https URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('PM_API_URL must use http or https');
  }
  return base;
}

export function resolveApiUrl(apiUrl, requestPath) {
  if (typeof requestPath !== 'string' || !requestPath.startsWith('/')) {
    throw new Error('API path must start with /');
  }
  if (/^\/{2}/.test(requestPath) || /^[a-z][a-z\d+.-]*:/i.test(requestPath)) {
    throw new Error('API path must be relative');
  }

  const base = normalizeApiUrl(apiUrl);
  const baseUrl = new URL(base.endsWith('/') ? base : `${base}/`);
  return requestPath.startsWith('/v1/')
    ? new URL(requestPath.slice(4), baseUrl)
    : new URL(requestPath.slice(1), baseUrl);
}

export async function callPmApi({
  apiUrl,
  token,
  fetchImpl = globalThis.fetch,
  method = 'GET',
  path,
  query,
  body,
  headers: extra
}) {
  if (typeof fetchImpl !== 'function') throw new Error('Fetch is unavailable');

  const url = resolveApiUrl(apiUrl, path);
  for (const [key, value] of Object.entries(query || {})) {
    if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  }

  const headers = { ...extra, Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetchImpl(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let data = text;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    data
  };
}

/**
 * The MCP server: the curated tools in tools.js and nothing else. `scopes` are the scopes of the token the caller is using, when
 * known (the remote endpoint knows): a token without `write` is only shown the read tools. The API enforces scopes on every
 * request either way, so this is about not offering what cannot work.
 */
export function createMcpServer({
  apiUrl = process.env.PM_API_URL,
  token = process.env.PM_API_TOKEN,
  scopes,
  headers,
  fetchImpl
} = {}) {
  const server = new McpServer({
    name: 'seferpm-api',
    version: process.env.APP_VERSION || 'dev'
  });

  for (const tool of toolsFor(scopes)) {
    server.registerTool(tool.name, {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.input,
      annotations: tool.annotations
    }, async (args) => formatResult(await callPmApi({ apiUrl, token, fetchImpl, headers, ...tool.request(args) })));
  }

  return server;
}

export async function main() {
  const server = createMcpServer();
  await server.connect(new StdioServerTransport());
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
