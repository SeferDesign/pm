// Biz (the sibling app for time and invoices), as an optional connection: sign in with Biz's own OAuth, read its client
// list, and tie pm clients to Biz clients (or create them from Biz's).
//
// Biz is its own authorization server. pm registers itself as a public client the first time (no secret to set up),
// signs in with PKCE, and keeps the tokens encrypted like the other accounts. The browser goes to Biz's web address; this
// server talks to Biz's API through an address it can reach from Docker (the API's direct port on your Mac).
import { createHash, randomBytes } from 'node:crypto';
import { redirectUri } from './accounts.js';

const settingName = 'biz_oauth_client';

const address = (value) => String(value ?? '').trim().replace(/\/+$/, '') || null;

/**
 * Where the browser goes to approve pm (Biz's web app), and where this server reaches Biz's API. The live Biz is on the
 * internet and is yours to name (BIZ_LIVE_WEB_URL and BIZ_LIVE_API_URL in .env); without them there is only the local one,
 * which is reached from inside Docker through the host (its direct API port; BIZ_LOCAL_WEB_URL and BIZ_LOCAL_API_URL change it).
 */
export function bizEnvironments(env = process.env) {
  const list = {};
  if (address(env.BIZ_LIVE_WEB_URL) && address(env.BIZ_LIVE_API_URL)) list.live = { webUrl: address(env.BIZ_LIVE_WEB_URL), apiUrl: address(env.BIZ_LIVE_API_URL) };
  list.local = { webUrl: address(env.BIZ_LOCAL_WEB_URL) || 'https://biz.localhost', apiUrl: address(env.BIZ_LOCAL_API_URL) || 'http://host.docker.internal:9001' };
  return list;
}

/**
 * The Biz to talk to: `live` or `local` (live unless chosen, when one is set up), or, when both BIZ_WEB_URL and BIZ_INTERNAL_URL are set in
 * .env, those addresses ("custom"), which win.
 */
export function bizEndpoints(environment, env = process.env) {
  if (env.BIZ_WEB_URL && env.BIZ_INTERNAL_URL) {
    return { environment: 'custom', webUrl: env.BIZ_WEB_URL.replace(/\/+$/, ''), apiUrl: env.BIZ_INTERNAL_URL.replace(/\/+$/, '') };
  }
  const environments = bizEnvironments(env);
  const chosen = Object.hasOwn(environments, environment) ? environment : environments.live ? 'live' : 'local';
  return { environment: chosen, ...environments[chosen] };
}

export const bizSettings = (env = process.env) => bizEndpoints(null, env);

/** A random verifier and its S256 challenge. */
export function createPkce() {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function post(url, { json, form, fetch, what }) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: json ? JSON.stringify(json) : new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(20_000)
  }).catch((error) => { throw new Error(`${what}: can't reach Biz at ${new URL(url).origin} (${error.cause?.code || error.message}). Is Biz running?`); });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`${what}: ${body?.error_description || body?.error || `HTTP ${response.status}`}`), { status: response.status });
  return body;
}

/**
 * Where Biz sends you back after you approve pm: the address you are using pm at (so it works from your phone over
 * Tailscale as well as on this Mac), or pm's own address. Biz takes any https address, and loopback over http.
 */
export function bizRedirect(oauth, origin) {
  let url;
  try {
    url = origin ? new URL(origin) : null;
  } catch {
    url = null;
  }
  const allowed = url && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
  return allowed ? `${url.origin}/connect/biz/callback` : redirectUri(oauth, 'biz');
}

/**
 * pm's registration with Biz for this return address (made once per address, and again if Biz's address changes).
 * Returns the client id.
 */
export async function ensureBizClient(store, oauth, { fetch = globalThis.fetch, redirect = redirectUri(oauth, 'biz') } = {}) {
  let known = JSON.parse((await store.getSetting(settingName)) || 'null');
  if (known?.api_url !== oauth.biz.apiUrl) known = { api_url: oauth.biz.apiUrl, clients: {} };
  if (known.clients?.[redirect]) return known.clients[redirect];
  const registered = await post(`${oauth.biz.apiUrl}/v1/oauth/register`, {
    json: { client_name: 'pm', redirect_uris: [redirect], token_endpoint_auth_method: 'none' }, fetch, what: 'Biz registration'
  });
  await store.setSetting(settingName, JSON.stringify({ api_url: known.api_url, clients: { ...known.clients, [redirect]: registered.client_id } }));
  return registered.client_id;
}

export function bizAuthorizeUrl(oauth, { clientId, state, challenge, redirect = redirectUri(oauth, 'biz') }) {
  const query = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirect, scope: 'read',
    state, code_challenge: challenge, code_challenge_method: 'S256'
  });
  return `${oauth.biz.webUrl}/oauth/authorize?${query}`;
}

const expiry = (seconds) => (seconds ? new Date(Date.now() + Number(seconds) * 1000).toISOString() : null);

/** Swaps the callback's code for tokens and finds out who they belong to. */
export async function completeBizSignIn(code, { oauth, clientId, verifier, redirect = redirectUri(oauth, 'biz'), fetch = globalThis.fetch }) {
  if (!code) throw new Error('Biz did not send a sign-in code');
  const token = await post(`${oauth.biz.apiUrl}/v1/oauth/token`, {
    form: { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, code_verifier: verifier }, fetch, what: 'Biz sign-in'
  });
  const response = await fetch(`${oauth.biz.apiUrl}/v1/oauth/userinfo`, { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(20_000) });
  const user = await response.json().catch(() => null);
  if (!response.ok || !user?.sub) throw new Error(`Biz account: ${user?.error || `HTTP ${response.status}`}`);
  return {
    token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiry(token.expires_in),
    account: { provider: 'biz', external_id: String(user.sub), login: user.email || String(user.sub), name: user.name || user.email || null, avatar_url: null, scopes: token.scope || 'read', oauth_client_id: clientId }
  };
}

/** A new access token (and the next refresh token; Biz rotates them) for a refresh token. */
export async function refreshBizToken(refreshToken, { oauth, clientId, fetch = globalThis.fetch }) {
  const token = await post(`${oauth.biz.apiUrl}/v1/oauth/token`, { form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }, fetch, what: 'Biz' });
  return { token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiry(token.expires_in) };
}

/** Biz's clients: { id, name, email }. Archived ones are left out. */
export async function listBizClients(token, { oauth, fetch = globalThis.fetch }) {
  const response = await fetch(`${oauth.biz.apiUrl}/v1/clients`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
    .catch((error) => { throw new Error(`Biz clients: can't reach Biz (${error.cause?.code || error.message}). Is Biz running?`); });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`Biz clients: ${body?.error || `HTTP ${response.status}`}`), { status: response.status });
  const list = Array.isArray(body) ? body : body?.items || [];
  return list.filter((client) => !client.archived).map((client) => ({ id: String(client.id), name: client.name, email: client.email || null }));
}

/**
 * The time logged for a Biz client between two days that is not yet archived on an invoice (the open time): `{ minutes, entries,
 * billable_minutes }`. Biz answers a paged list with the totals of everything that matches, so one entry is asked for and only the
 * totals are read.
 */
export async function listBizOpenTime(token, { clientId, from, to }, { oauth, fetch = globalThis.fetch }) {
  const ask = async (extra) => {
    const query = new URLSearchParams({ client_id: String(clientId), from, to, archived: 'false', page: '1', page_size: '1', ...extra });
    const response = await fetch(`${oauth.biz.apiUrl}/v1/time-entries?${query}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
      .catch((error) => { throw new Error(`Biz time: can't reach Biz (${error.cause?.code || error.message}). Is Biz running?`); });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(`Biz time: ${body?.error || `HTTP ${response.status}`}`), { status: response.status });
    if (!Number.isFinite(Number(body?.total_minutes))) throw new Error('Biz time: Biz did not say how many minutes (is it older than pm expects?)');
    return body;
  };
  const [all, billable] = await Promise.all([ask({}), ask({ billable: 'true' })]);
  return { minutes: Number(all.total_minutes), entries: Number(all.total ?? 0), billable_minutes: Number(billable.total_minutes) };
}
