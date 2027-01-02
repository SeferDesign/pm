import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from './server.js';

const bearerPattern = /^Bearer\s+(.+)$/i;

function jsonRpcError(res, status, code, message) {
  return res.status(status).json({ jsonrpc: '2.0', error: { code, message }, id: null });
}

// Stateless Streamable HTTP handler for Express. The caller's bearer token is
// forwarded to the API, so MCP clients get exactly the access their key grants. `resourceMetadataUrl` (a string, or a
// function of the request) tells clients without a token where to find the OAuth sign-in details. `scopesOf(req)` gives the
// scopes of the caller's token, if the host knows them, so a read-only token is only shown the read tools.
export function createMcpHttpHandler({ apiUrl, resourceMetadataUrl, scopesOf }) {
  return async (req, res) => {
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      return jsonRpcError(res, 405, -32000, 'Method not allowed');
    }

    const token = bearerPattern.exec(req.headers.authorization || '')?.[1];
    if (!token) {
      const metadataUrl = typeof resourceMetadataUrl === 'function' ? resourceMetadataUrl(req) : resourceMetadataUrl;
      res.set('WWW-Authenticate', metadataUrl ? `Bearer resource_metadata="${metadataUrl}"` : 'Bearer');
      return jsonRpcError(res, 401, -32001, 'Bearer token required');
    }

    // A caller that gave up Run (the Mac app's chat) keeps that for every call made on its behalf.
    const headers = req.headers['x-pm-no-run'] ? { 'X-PM-No-Run': '1' } : undefined;
    const server = createMcpServer({ apiUrl, token, scopes: scopesOf?.(req), headers });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });
    res.on('close', () => {
      transport.close();
      server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error('MCP request failed:', error.message);
      if (!res.headersSent) jsonRpcError(res, 500, -32603, 'Internal server error');
    }
  };
}
