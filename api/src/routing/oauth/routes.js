// OAuth 2.1 for pm's own apps (the `pm` command and the Mac app): the API is its own authorization server. Clients register themselves (RFC 7591) as
// public clients and must use PKCE (S256). The person approves each client on the web app's consent page, which calls
// the session-only account router below. Access tokens are short-lived and refresh tokens rotate; both are opaque and
// stored only as SHA-256 digests. Every grant carries scopes: `read` (GET requests), `write` (everything else), and `email` and `run` (access.js).
import express, { Router } from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { parseId } from '../validation.js';

export const supportedScopes = ['read', 'write', 'email', 'run'];
// Ticked for them only when the app is one of pm's own (the names they register with): another asks, and the person ticks.
const optInScopes = ['email', 'run'];
const ownApp = (name) => /^pm (CLI )?on /.test(String(name ?? ''));
const preselected = (name, scopes) => (ownApp(name) ? scopes : scopes.filter((scope) => !optInScopes.includes(scope)));
export const accessTokenPrefix = 'pmo_';
const refreshTokenPrefix = 'pmr_';
const accessTokenTtlSeconds = 60 * 60;
const refreshTokenTtlSeconds = 60 * 60 * 24 * 30;
const authorizationCodeTtlSeconds = 5 * 60;
const codeChallengePattern = /^[A-Za-z0-9_-]{43,128}$/;
const codeVerifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
const blockedRedirectSchemes = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:']);
const publicPaths = /^\/oauth\/(?:token|register|revoke|device_authorization)$/;
const deviceGrantType = 'urn:ietf:params:oauth:grant-type:device_code';
const deviceCodeTtlSeconds = 10 * 60;
const devicePollIntervalSeconds = 5;
// A client polling every `interval` seconds can look a second early, so only calls clearly faster than that are refused.
const deviceTooFastSeconds = devicePollIntervalSeconds - 1;
// A refresh token that was just used may be presented again, for a client that never saw the answer or two of its
// processes that refreshed at once. Later reuse means the token leaked.
const refreshReuseGraceSeconds = 30;
const userCodeAlphabet = 'BCDFGHJKLMNPQRSTVWXZ';

export function hashOAuthToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function isOAuthAccessToken(token) {
  return typeof token === 'string' && token.startsWith(accessTokenPrefix);
}

// Whether a token with these scopes may make this request: `read` covers GET and HEAD, `write` everything else.
export function scopeAllowsMethod(scopes, method) {
  return scopes.includes(['GET', 'HEAD'].includes(method) ? 'read' : 'write');
}

export function parseScopes(value) {
  const scopes = [...new Set(String(value ?? '').split(/\s+/).filter(Boolean))];
  return scopes.every((scope) => supportedScopes.includes(scope)) ? scopes : null;
}

// The scope string stored on an API key: read is always included. Null when the input names an unknown scope.
export function normalizeScope(value) {
  const scopes = parseScopes(value);
  return scopes && supportedScopes.filter((scope) => scope === 'read' || scopes.includes(scope)).join(' ');
}

function validRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return loopbackHosts.has(url.hostname);
  return !blockedRedirectSchemes.has(url.protocol);
}

// Exact match, except that a loopback client may use any port (RFC 8252).
function redirectMatches(registered, requested) {
  if (registered === requested) return true;
  try {
    const left = new URL(registered);
    const right = new URL(requested);
    if (left.protocol !== 'http:' || right.protocol !== 'http:' || !loopbackHosts.has(left.hostname)) return false;
    left.port = '';
    right.port = '';
    return left.href === right.href;
  } catch {
    return false;
  }
}

function safeEqual(first, second) {
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Eight consonants shown as XXXX-XXXX: easy to read out and type, and with no vowels it cannot spell a word.
function generateUserCode() {
  const letters = Array.from(randomBytes(8), (byte) => userCodeAlphabet[byte % userCodeAlphabet.length]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

export function normalizeUserCode(value) {
  const letters = String(value ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  return letters.length === 8 ? `${letters.slice(0, 4)}-${letters.slice(4)}` : null;
}

function oauthError(res, status, error, description) {
  return res.status(status).json({ error, error_description: description });
}

// The metadata, registration, token and revocation endpoints are called by other origins (browser-based clients),
// carry no cookies, and are protected by PKCE and the registered redirect URIs instead.
export function oauthPublicCors(req, res, next) {
  if (!req.path.startsWith('/.well-known/') && !publicPaths.test(req.path.replace(/^\/v1/, ''))) return next();
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type, MCP-Protocol-Version');
  res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  return next();
}

export function createOAuthRouters(store, { publicApiUrl, publicAppUrl } = {}) {
  const configuredApiUrl = publicApiUrl?.replace(/\/+$/, '');
  const appUrl = publicAppUrl?.replace(/\/+$/, '');
  const apiOrigin = (req) => configuredApiUrl || `${req.protocol}://${req.get('host')}`;

  function randomToken(prefix) {
    return `${prefix}${randomBytes(32).toString('base64url')}`;
  }

  // ---- Discovery documents (served from the API's root, outside /v1) ----
  const discovery = Router();
  discovery.use((req, res, next) => {
    if (!appUrl) return res.status(404).json({ error: 'OAuth is not configured' });
    res.set('Cache-Control', 'public, max-age=300');
    return next();
  });
  // What an MCP client reads first: the MCP endpoint is a protected resource, and this API is its authorization server.
  const protectedResource = (req, res) => res.json({
    resource: `${apiOrigin(req)}/v1/mcp`,
    resource_name: 'pm',
    authorization_servers: [apiOrigin(req)],
    scopes_supported: supportedScopes,
    bearer_methods_supported: ['header']
  });
  discovery.get('/oauth-protected-resource', protectedResource);
  discovery.get('/oauth-protected-resource/v1/mcp', protectedResource);
  discovery.get('/oauth-authorization-server', (req, res) => res.json({
    issuer: apiOrigin(req),
    authorization_endpoint: `${appUrl}/oauth/authorize`,
    token_endpoint: `${apiOrigin(req)}/v1/oauth/token`,
    registration_endpoint: `${apiOrigin(req)}/v1/oauth/register`,
    revocation_endpoint: `${apiOrigin(req)}/v1/oauth/revoke`,
    scopes_supported: supportedScopes,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token', deviceGrantType],
    device_authorization_endpoint: `${apiOrigin(req)}/v1/oauth/device_authorization`,
    userinfo_endpoint: `${apiOrigin(req)}/v1/oauth/userinfo`,
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none']
  }));

  // ---- Registration, token and revocation endpoints (mounted at /v1/oauth, no sign-in) ----
  const protocol = Router();
  protocol.use(express.urlencoded({ extended: false, limit: '100kb' }));

  protocol.post('/register', async (req, res) => {
    const body = req.body ?? {};
    const redirectUris = body.redirect_uris;
    if (!Array.isArray(redirectUris) || !redirectUris.length || redirectUris.length > 10 || !redirectUris.every(validRedirectUri)) {
      return oauthError(res, 400, 'invalid_redirect_uri', 'redirect_uris must list 1 to 10 https, loopback http, or app URLs without fragments');
    }
    if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== 'none') {
      return oauthError(res, 400, 'invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") are supported');
    }
    // eslint-disable-next-line no-control-regex
    const name = typeof body.client_name === 'string' ? body.client_name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) : '';
    const client = await store.createOAuthClient({
      client_id: `pmc_${randomBytes(18).toString('base64url')}`,
      client_name: name || 'Unnamed application',
      redirect_uris: [...new Set(redirectUris)]
    });
    return res.status(201).json({
      client_id: client.client_id,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.client_name,
      redirect_uris: client.redirect_uris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    });
  });

  // Who an OAuth token belongs to, so an app can say "Signed in as ...". Any scope will do.
  protocol.get('/userinfo', async (req, res) => {
    const profile = req.authOAuthUserId ? await store.getUserProfile(req.authOAuthUserId) : undefined;
    if (!profile) return res.status(401).json({ error: 'Unauthorized' });
    return res.json({ sub: String(profile.id), email: profile.email, name: [profile.first_name, profile.last_name].filter(Boolean).join(' ') });
  });

  // RFC 8628: for programs with no browser (a terminal over SSH). They show the person a short code to approve elsewhere.
  protocol.post('/device_authorization', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const body = req.body ?? {};
    const client = await store.getOAuthClient(typeof body.client_id === 'string' ? body.client_id.slice(0, 64) : '');
    if (!client) return oauthError(res, 401, 'invalid_client', 'Unknown client_id');
    const requested = parseScopes(body.scope);
    if (!requested) return oauthError(res, 400, 'invalid_scope', `Supported scopes are: ${supportedScopes.join(', ')}`);
    const deviceCode = randomBytes(32).toString('base64url');
    for (let attempt = 0; ; attempt += 1) {
      const userCode = generateUserCode();
      try {
        await store.createOAuthDeviceCode({
          device_code_hash: hashOAuthToken(deviceCode),
          user_code: userCode,
          client_id: client.client_id,
          scope: requested.join(' '),
          ttlSeconds: deviceCodeTtlSeconds
        });
        const verificationUri = `${appUrl}/oauth/device`;
        return res.json({
          device_code: deviceCode,
          user_code: userCode,
          verification_uri: verificationUri,
          verification_uri_complete: `${verificationUri}?user_code=${userCode}`,
          expires_in: deviceCodeTtlSeconds,
          interval: devicePollIntervalSeconds
        });
      } catch (error) {
        if (error?.code !== 'ER_DUP_ENTRY' || attempt >= 4) throw error;
      }
    }
  });

  async function issueTokens(res, grantId, scope) {
    const accessToken = randomToken(accessTokenPrefix);
    const refreshToken = randomToken(refreshTokenPrefix);
    await store.createOAuthToken({ token_hash: hashOAuthToken(accessToken), grant_id: grantId, kind: 'access', ttlSeconds: accessTokenTtlSeconds });
    await store.createOAuthToken({ token_hash: hashOAuthToken(refreshToken), grant_id: grantId, kind: 'refresh', ttlSeconds: refreshTokenTtlSeconds });
    return res.json({
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: accessTokenTtlSeconds,
      refresh_token: refreshToken,
      scope
    });
  }

  protocol.post('/token', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.set('Pragma', 'no-cache');
    const body = req.body ?? {};
    const field = (name) => (typeof body[name] === 'string' ? body[name] : '');
    const client = await store.getOAuthClient(field('client_id').slice(0, 64));
    if (!client) return oauthError(res, 401, 'invalid_client', 'Unknown client_id');

    if (field('grant_type') === 'authorization_code') {
      const verifier = field('code_verifier');
      const code = field('code') && await store.consumeOAuthAuthorizationCode(hashOAuthToken(field('code')));
      if (!code || code.client_id !== client.client_id || code.redirect_uri !== field('redirect_uri') ||
          !codeVerifierPattern.test(verifier) ||
          !safeEqual(createHash('sha256').update(verifier).digest('base64url'), code.code_challenge)) {
        return oauthError(res, 400, 'invalid_grant', 'The authorization code is invalid, expired, or already used');
      }
      const grantId = await store.createOAuthGrant({ user_id: code.user_id, client_id: client.client_id, scope: code.scope });
      return issueTokens(res, grantId, code.scope);
    }

    if (field('grant_type') === 'refresh_token') {
      const hash = field('refresh_token') && hashOAuthToken(field('refresh_token'));
      const token = hash && await store.getOAuthRefreshToken(hash);
      if (!token || token.revoked_at || token.client_id !== client.client_id) {
        return oauthError(res, 400, 'invalid_grant', 'The refresh token is invalid, expired, or revoked');
      }
      // A refresh token works once. Seeing one again after the grace period means either it leaked, or the app never received the
      // answer that replaced it (a phone suspends an app, or loses signal, with a refresh in flight, and then still holds the old
      // token). It is only a leak if the token that replaced it was used as well: when this is the last token the grant used and it
      // still holds an unspent one, the app lost an answer, so it is given a new pair rather than signed out (the unspent token,
      // which never reached anyone, is thrown away). Otherwise the whole grant ends.
      if (token.used_at) {
        if (token.used_seconds_ago > refreshReuseGraceSeconds && !await store.replaceUnreceivedOAuthRefreshToken(hash, token.grant_id)) {
          await store.revokeOAuthGrantById(token.grant_id);
          return oauthError(res, 400, 'invalid_grant', 'The refresh token was already used; the grant has been revoked');
        }
      } else {
        // If this loses a race with another request using the same token, that one is within the grace period too.
        await store.useOAuthRefreshToken(hash);
      }
      return issueTokens(res, token.grant_id, token.scope);
    }

    if (field('grant_type') === deviceGrantType) {
      const deviceCodeHash = field('device_code') ? hashOAuthToken(field('device_code')) : null;
      const device = deviceCodeHash && await store.pollOAuthDeviceCode(deviceCodeHash);
      if (!device) return oauthError(res, 400, 'expired_token', 'The device code has expired. Start again.');
      if (device.client_id !== client.client_id) return oauthError(res, 400, 'invalid_grant', 'The device code was issued to a different client');
      if (device.seconds_since_poll !== null && device.seconds_since_poll < deviceTooFastSeconds) {
        return oauthError(res, 400, 'slow_down', `Poll no more often than every ${devicePollIntervalSeconds} seconds`);
      }
      if (device.status === 'pending') return oauthError(res, 400, 'authorization_pending', 'Waiting for the person to approve');
      if (!await store.consumeOAuthDeviceCode(deviceCodeHash)) return oauthError(res, 400, 'expired_token', 'The device code has expired. Start again.');
      if (device.status === 'denied') return oauthError(res, 400, 'access_denied', 'The person denied the request');
      const grantId = await store.createOAuthGrant({ user_id: device.user_id, client_id: client.client_id, scope: device.granted_scope });
      return issueTokens(res, grantId, device.granted_scope);
    }

    return oauthError(res, 400, 'unsupported_grant_type', 'grant_type must be authorization_code, refresh_token, or the device code grant');
  });

  // RFC 7009: revoking a token ends the whole grant. Unknown tokens are not an error.
  protocol.post('/revoke', async (req, res) => {
    const token = req.body?.token;
    if (typeof token === 'string' && token) await store.revokeOAuthGrantByToken(hashOAuthToken(token));
    return res.status(200).json({});
  });

  // ---- Consent and connected apps (mounted at /v1/auth/oauth, browser session only) ----
  const account = Router();
  account.use((req, res, next) => (req.authUser ? next() : res.status(401).json({ error: 'Unauthorized' })));

  async function validateAuthorizationRequest(req, params) {
    // The consent page shows `error` to the person, so it is a sentence; `code` is the OAuth error name.
    const fail = (code, description) => ({ error: description, code });
    const client = typeof params.client_id === 'string' ? await store.getOAuthClient(params.client_id.slice(0, 64)) : undefined;
    if (!client) return fail('invalid_client', 'This application is not registered. Ask it to connect again.');
    if (typeof params.redirect_uri !== 'string' || !client.redirect_uris.some((uri) => redirectMatches(uri, params.redirect_uri))) {
      return fail('invalid_redirect_uri', 'The redirect address does not match what the application registered.');
    }
    if (params.response_type !== 'code') return fail('unsupported_response_type', 'response_type must be "code".');
    if (params.code_challenge_method !== 'S256' || typeof params.code_challenge !== 'string' || !codeChallengePattern.test(params.code_challenge)) {
      return fail('invalid_request', 'A PKCE S256 code_challenge is required.');
    }
    const requested = parseScopes(params.scope);
    if (!requested) return fail('invalid_scope', `Supported scopes are: ${supportedScopes.join(', ')}.`);
    const origin = apiOrigin(req);
    if (params.resource !== undefined && ![`${origin}/v1/mcp`, `${origin}/v1`, origin].includes(String(params.resource).replace(/\/+$/, ''))) {
      return fail('invalid_target', 'The requested resource is not served by this server.');
    }
    // Read is always granted. Without a scope parameter the person chooses, starting from read only.
    const available = requested.length ? ['read', ...requested.filter((scope) => scope !== 'read')] : supportedScopes;
    return {
      client,
      available,
      selected: requested.length ? preselected(client.client_name, available) : ['read'],
      state: typeof params.state === 'string' ? params.state.slice(0, 2048) : undefined
    };
  }

  function redirectWith(redirectUri, parameters) {
    const url = new URL(redirectUri);
    for (const [name, value] of Object.entries(parameters)) if (value !== undefined) url.searchParams.set(name, value);
    return url.toString();
  }

  account.get('/authorization', async (req, res) => {
    const checked = await validateAuthorizationRequest(req, req.query);
    if (checked.error) return res.status(400).json(checked);
    return res.json({
      client: { client_id: checked.client.client_id, client_name: checked.client.client_name },
      available_scopes: checked.available,
      selected_scopes: checked.selected
    });
  });

  account.post('/authorization', async (req, res) => {
    const body = req.body ?? {};
    const checked = await validateAuthorizationRequest(req, body);
    if (checked.error) return res.status(400).json(checked);
    const issuer = apiOrigin(req);
    if (body.approve !== true) {
      return res.json({ redirect_to: redirectWith(body.redirect_uri, { error: 'access_denied', state: checked.state, iss: issuer }) });
    }
    const granted = Array.isArray(body.granted_scopes) ? parseScopes(body.granted_scopes.join(' ')) : null;
    if (!granted?.includes('read') || !granted.every((scope) => checked.available.includes(scope))) {
      return res.status(400).json({ error: 'Choose from the scopes the application asked for; read is required.', code: 'invalid_scope' });
    }
    const code = randomBytes(32).toString('base64url');
    await store.createOAuthAuthorizationCode({
      code_hash: hashOAuthToken(code),
      client_id: checked.client.client_id,
      user_id: req.authUser.id,
      redirect_uri: body.redirect_uri,
      code_challenge: body.code_challenge,
      scope: supportedScopes.filter((scope) => granted.includes(scope)).join(' '),
      resource: typeof body.resource === 'string' ? body.resource.slice(0, 2048) : null,
      ttlSeconds: authorizationCodeTtlSeconds
    });
    return res.json({ redirect_to: redirectWith(body.redirect_uri, { code, state: checked.state, iss: issuer }) });
  });

  async function describeDeviceRequest(userCodeInput) {
    const userCode = normalizeUserCode(userCodeInput);
    const device = userCode && await store.getOAuthDeviceCodeByUserCode(userCode);
    const client = device?.status === 'pending' && await store.getOAuthClient(device.client_id);
    if (!client) return { error: 'That code is not valid, has expired, or was already used. Start again from the program.', code: 'invalid_user_code' };
    const requested = parseScopes(device.scope) ?? [];
    const available = requested.length ? ['read', ...requested.filter((scope) => scope !== 'read')] : supportedScopes;
    return { userCode, client, available, selected: requested.length ? preselected(client.client_name, available) : ['read'] };
  }

  account.get('/device', async (req, res) => {
    const described = await describeDeviceRequest(req.query.user_code);
    if (described.error) return res.status(404).json(described);
    return res.json({
      user_code: described.userCode,
      client: { client_id: described.client.client_id, client_name: described.client.client_name },
      available_scopes: described.available,
      selected_scopes: described.selected
    });
  });

  account.post('/device', async (req, res) => {
    const described = await describeDeviceRequest(req.body?.user_code);
    if (described.error) return res.status(404).json(described);
    const approved = req.body.approve === true;
    const granted = approved && Array.isArray(req.body.granted_scopes) ? parseScopes(req.body.granted_scopes.join(' ')) : null;
    if (approved && (!granted?.includes('read') || !granted.every((scope) => described.available.includes(scope)))) {
      return res.status(400).json({ error: 'Choose from the scopes the application asked for; read is required.', code: 'invalid_scope' });
    }
    const decided = await store.decideOAuthDeviceCode(described.userCode, {
      user_id: req.authUser.id,
      approved,
      granted_scope: approved ? supportedScopes.filter((scope) => granted.includes(scope)).join(' ') : null
    });
    if (!decided) return res.status(404).json({ error: 'That code was already used or has expired.', code: 'invalid_user_code' });
    return res.json({ approved });
  });

  // MySQL returns UTC date-times without a zone; send them as ISO 8601 so browsers read them as UTC.
  const asUtc = (value) => (value && !String(value).endsWith('Z') ? `${String(value).replace(' ', 'T')}Z` : value);
  account.get('/grants', async (req, res) => {
    const grants = await store.getOAuthGrantsByUser(req.authUser.id);
    return res.json(grants.map((grant) => ({ ...grant, created_at: asUtc(grant.created_at), last_used_at: asUtc(grant.last_used_at) })));
  });

  account.delete('/grants/:id', async (req, res) => {
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ error: 'Grant id must be a positive integer' });
    if (!await store.revokeOAuthGrant(req.authUser.id, id)) return res.status(404).json({ error: 'Connected app not found' });
    return res.sendStatus(204);
  });

  // Where an MCP client learns how to sign in, sent with every 401 from the MCP endpoint (RFC 9728).
  const resourceMetadataUrl = (req) => (appUrl ? `${apiOrigin(req)}/.well-known/oauth-protected-resource/v1/mcp` : undefined);

  return { discovery, protocol, account, resourceMetadataUrl };
}
