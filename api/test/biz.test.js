import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { decryptToken, loadCredentials, readState } from '../src/accounts.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'test-key';
const auth = { authorization: 'Bearer t' };
const oauth = {
  github: {}, clickup: {}, linear: {}, tokenKey: key, appUrl: 'https://pm.localhost',
  biz: { webUrl: 'https://biz.localhost', apiUrl: 'http://host.docker.internal:9001' }
};

function fakeBiz({ clients = [{ id: 7, name: 'Globex', email: 'a@b.c' }, { id: 8, name: 'Acme Co' }, { id: 9, name: 'Gone', archived: true }] } = {}) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    const path = url.replace('http://host.docker.internal:9001', '');
    calls.push({ path, method: options.method || 'GET', body: options.body, auth: options.headers?.Authorization });
    const ok = (body, status = 201) => ({ ok: true, status, json: async () => body });
    if (path === '/v1/oauth/register') return ok({ client_id: 'sbc_pm' });
    if (path === '/v1/oauth/token') {
      const form = new URLSearchParams(options.body);
      return ok(form.get('grant_type') === 'refresh_token'
        ? { access_token: 'sbo_new', refresh_token: 'sbr_new', expires_in: 3600 }
        : { access_token: 'sbo_1', refresh_token: 'sbr_1', expires_in: 60, scope: 'read' });
    }
    if (path === '/v1/oauth/userinfo') return ok({ sub: '42', email: 'rob@example.com', name: 'Rob' });
    if (path === '/v1/clients') return ok(clients);
    throw new Error(`unexpected ${path}`);
  };
  return { fetch, calls };
}

async function connected() {
  const store = new MemoryStore();
  const { fetch, calls } = fakeBiz();
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const started = (await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth, payload: { return_to: '/clients' } })).json();
  const url = new URL(started.url);
  const done = await inject(app, { method: 'POST', url: '/v1/accounts/biz/callback', headers: auth, payload: { code: 'c1', state: url.searchParams.get('state') } });
  return { store, app, calls, url, done };
}

test('connecting Biz: pm registers itself, signs in with PKCE, and keeps the verifier out of sight', async () => {
  const { store, calls, url, done } = await connected();
  assert.deepEqual([url.origin + url.pathname, url.searchParams.get('client_id'), url.searchParams.get('scope'), url.searchParams.get('code_challenge_method')], ['https://biz.localhost/oauth/authorize', 'sbc_pm', 'read', 'S256']);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://pm.localhost/connect/biz/callback');
  assert.deepEqual(JSON.parse(calls[0].body), { client_name: 'pm', redirect_uris: ['https://pm.localhost/connect/biz/callback'], token_endpoint_auth_method: 'none' });
  // The verifier is in the state but encrypted, and only the matching challenge was sent out.
  const { extra } = readState(url.searchParams.get('state'), 'biz', key);
  assert.match(extra.verifier, /^[A-Za-z0-9_-]{43,}$/);
  assert.doesNotMatch(url.searchParams.get('state'), new RegExp(extra.verifier));
  assert.equal(done.statusCode, 201);
  assert.deepEqual([done.json().account.login, done.json().return_to], ['rob@example.com', '/clients']);
  const form = new URLSearchParams(calls.find((call) => call.path === '/v1/oauth/token').body);
  assert.deepEqual([form.get('grant_type'), form.get('code_verifier'), form.get('client_id')], ['authorization_code', extra.verifier, 'sbc_pm']);
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'sbr_1');
  // Registered once: a second sign-in reuses it.
  assert.equal(calls.filter((call) => call.path === '/v1/oauth/register').length, 1);
});

test('an expiring Biz token is renewed with its refresh token before use', async () => {
  const { store, calls } = await connected();
  const credentials = await loadCredentials(store, { tokenKey: key }, { oauth, fetch: fakeBiz().fetch });
  assert.equal(credentials.biz[0].token, 'sbo_new');
  assert.equal(decryptToken(store.accounts[0].refresh_token_encrypted, key), 'sbr_new');
  assert.ok(calls.length > 0);
});

test('Biz\'s clients are listed with what they are tied to, and can be created or linked in one go', async () => {
  const { store, app } = await connected();
  const existing = await store.createClient({ slug: 'acme-co', name: 'Acme Co' });
  await store.createClient({ slug: 'solo', name: 'Solo' });

  const listed = (await inject(app, { url: '/v1/biz/clients', headers: auth })).json();
  assert.equal(listed.connected, true);
  assert.deepEqual(listed.clients.map((client) => [client.id, client.name, client.client, client.suggested?.slug ?? null]), [['7', 'Globex', null, null], ['8', 'Acme Co', null, 'acme-co']]);

  const imported = (await inject(app, { method: 'POST', url: '/v1/biz/import', headers: auth, payload: {} })).json();
  assert.deepEqual([imported.created.map((client) => client.slug), imported.linked.map((client) => client.slug)], [['globex'], ['acme-co']]);
  assert.equal(existing.biz_client_id, '8');
  assert.equal(store.clients.find((client) => client.slug === 'globex').biz_client_id, '7');
  // Done: nothing is left to import, and tying one Biz client to two pm clients is refused.
  assert.deepEqual((await inject(app, { method: 'POST', url: '/v1/biz/import', headers: auth, payload: {} })).json(), { created: [], linked: [] });
  const clash = await inject(app, { method: 'PATCH', url: '/v1/clients/solo', headers: auth, payload: { biz_client_id: '7' } });
  assert.equal(clash.statusCode, 409);
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/clients/solo', headers: auth, payload: { biz_client_id: '' } })).json().biz_client_id, null);
});

test('without a Biz account there is nothing to list, and an unreachable Biz says so', async () => {
  const store = new MemoryStore();
  const down = async () => { throw Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch: down });
  assert.deepEqual((await inject(app, { url: '/v1/biz/clients', headers: auth })).json(), { connected: false, clients: [] });
  const refused = await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth });
  assert.equal(refused.statusCode, 502);
  assert.match(refused.json().error, /can't reach Biz.*Is Biz running/);
});

test('Biz is the live one unless you choose local; switching asks first and clears what only fits the other', async () => {
  const { bizEndpoints, bizEnvironments } = await import('../src/biz.js');
  const live = { BIZ_LIVE_WEB_URL: 'https://biz.example.test/', BIZ_LIVE_API_URL: 'https://api.biz.example.test' };
  assert.deepEqual(bizEndpoints(null, live), { environment: 'live', webUrl: 'https://biz.example.test', apiUrl: 'https://api.biz.example.test' });
  assert.equal(bizEndpoints('local', live).apiUrl, 'http://host.docker.internal:9001');
  assert.equal(bizEndpoints('nonsense', live).environment, 'live');
  // Without a live Biz named in .env there is only the local one.
  assert.deepEqual(Object.keys(bizEnvironments({})), ['local']);
  assert.equal(bizEndpoints(null, {}).environment, 'local');
  assert.equal(bizEndpoints('live', {}).environment, 'local');
  assert.equal(bizEnvironments({ BIZ_LOCAL_WEB_URL: 'https://b.test:1', BIZ_LOCAL_API_URL: 'http://x:2' }).local.webUrl, 'https://b.test:1');
  assert.deepEqual(bizEndpoints('live', { BIZ_WEB_URL: 'https://b.example/', BIZ_INTERNAL_URL: 'http://b:1/' }), { environment: 'custom', webUrl: 'https://b.example', apiUrl: 'http://b:1' });

  // A fresh pm talks to the live Biz, when .env names one.
  Object.assign(process.env, live);
  const store = new MemoryStore();
  const { fetch, calls } = fakeBiz();
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth: { ...oauth, biz: undefined }, fetch: async (url, options) => fetch(url.replace('https://api.biz.example.test', 'http://host.docker.internal:9001'), options) });
  assert.equal((await inject(app, { url: '/v1/settings', headers: auth })).json().biz_environment, 'live');
  const liveUrl = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth })).json().url);
  assert.equal(liveUrl.origin, 'https://biz.example.test');
  assert.ok(calls[0].path === '/v1/oauth/register');
  const callback = await inject(app, { method: 'POST', url: '/v1/accounts/biz/callback', headers: auth, payload: { code: 'c', state: liveUrl.searchParams.get('state') } });
  assert.equal(callback.statusCode, 201);
  await store.createClient({ slug: 'acme', name: 'Acme', biz_client_id: '8' });

  // Moving to local drops the live account and ties, but only once confirmed.
  const asked = await inject(app, { method: 'PATCH', url: '/v1/settings', headers: auth, payload: { biz_environment: 'local' } });
  assert.equal(asked.statusCode, 409);
  assert.match(asked.json().error, /disconnects your Biz account and unties 1 client/);
  assert.equal(store.accounts.length, 1);
  const switched = await inject(app, { method: 'PATCH', url: '/v1/settings', headers: auth, payload: { biz_environment: 'local', force: true } });
  assert.equal(switched.json().biz_environment, 'local');
  assert.deepEqual([store.accounts.length, store.clients[0].biz_client_id], [0, null]);
  const local = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth })).json().url);
  assert.equal(local.origin, 'https://biz.localhost');
  // pm registers again with the other Biz.
  assert.equal(calls.filter((call) => call.path === '/v1/oauth/register').length, 2);
  // Choosing what is already chosen changes nothing, and a made-up one is refused.
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/settings', headers: auth, payload: { biz_environment: 'local' } })).statusCode, 200);
  assert.equal((await inject(app, { method: 'PATCH', url: '/v1/settings', headers: auth, payload: { biz_environment: 'moon' } })).statusCode, 400);
});

test('connecting from another device (over Tailscale): Biz sends you back to the address you are using', async () => {
  const store = new MemoryStore();
  const { fetch, calls } = fakeBiz();
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const origin = 'https://my-mac.my-tailnet.ts.net:8443';
  const url = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth, payload: { origin } })).json().url);
  assert.equal(url.searchParams.get('redirect_uri'), `${origin}/connect/biz/callback`);
  assert.deepEqual(JSON.parse(calls[0].body).redirect_uris, [`${origin}/connect/biz/callback`]);
  const done = await inject(app, { method: 'POST', url: '/v1/accounts/biz/callback', headers: auth, payload: { code: 'c', state: url.searchParams.get('state') } });
  assert.equal(done.statusCode, 201);
  // The code is exchanged for the same address it was issued to, and the account remembers which registration it uses.
  assert.equal(new URLSearchParams(calls.find((call) => call.path === '/v1/oauth/token').body).get('redirect_uri'), `${origin}/connect/biz/callback`);
  assert.equal(store.accounts[0].oauth_client_id, 'sbc_pm');

  // One registration per address: the same one again reuses it; a new one registers again.
  await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth, payload: { origin } });
  assert.equal(calls.filter((call) => call.path === '/v1/oauth/register').length, 1);
  await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth, payload: {} });
  assert.equal(calls.filter((call) => call.path === '/v1/oauth/register').length, 2);
  // Addresses Biz would not accept (or that are not addresses) fall back to pm's own.
  const odd = new URL((await inject(app, { method: 'POST', url: '/v1/accounts/biz/authorize', headers: auth, payload: { origin: 'javascript:alert(1)' } })).json().url);
  assert.equal(odd.searchParams.get('redirect_uri'), 'https://pm.localhost/connect/biz/callback');
});
