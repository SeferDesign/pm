// Connected GitHub, ClickUp, Linear and Jira accounts: the OAuth sign-in, the encrypted tokens, and which token reads which project.
//
// Sign-in runs through the web app. The API builds the provider's authorize URL with a signed `state`, the provider sends
// the browser back to https://pm.localhost/connect/<provider>/callback, and the web server hands the code to the API,
// which swaps it for a token, looks up who it belongs to, and stores the token encrypted with TOKEN_ENCRYPTION_KEY.
import { bizSettings, refreshBizToken } from './biz.js';
import { googleSettings, refreshGoogleToken } from './google.js';
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const providers = ['github', 'clickup', 'linear', 'jira', 'bitbucket', 'google', 'biz'];
export const providerLabels = { github: 'GitHub', clickup: 'ClickUp', linear: 'Linear', jira: 'Jira', bitbucket: 'Bitbucket', google: 'Google', biz: 'Biz', pm: 'pm' };
// Jira and Bitbucket have no app to register: an account is an email and an API token (Jira also a site), pasted in (see
// sources/jira.js and sources/bitbucket.js).
export const tokenProviders = ['jira', 'bitbucket'];
// GitHub can be connected either way. A personal access token is for repositories whose organisation does not let pm's OAuth
// app in (and you cannot change that): it works for what the token was given. Its account is told apart by `token:` ahead of
// the id, since one person can have several tokens, each for a different organisation (a fine-grained token covers one owner).
const tokenIdPrefix = 'token:';
export const githubTokenId = (token) => `${tokenIdPrefix}${createHash('sha256').update(String(token)).digest('hex').slice(0, 24)}`;
/** Whether an account holds a pasted token (Jira, Bitbucket, a GitHub personal access token) rather than an OAuth sign-in. */
export const isTokenAccount = (account) => tokenProviders.includes(account.provider) || String(account.external_id).startsWith(tokenIdPrefix);
// Renew a Linear token this long before it expires, so a sync never starts with one about to lapse.
const refreshMarginMs = 10 * 60 * 1000;
const stateLifetimeMs = 15 * 60 * 1000;

export function oauthSettings(env = process.env) {
  return {
    github: { clientId: env.GITHUB_CLIENT_ID || null, clientSecret: env.GITHUB_CLIENT_SECRET || null },
    clickup: { clientId: env.CLICKUP_CLIENT_ID || null, clientSecret: env.CLICKUP_CLIENT_SECRET || null },
    linear: { clientId: env.LINEAR_CLIENT_ID || null, clientSecret: env.LINEAR_CLIENT_SECRET || null },
    google: { clientId: env.GOOGLE_CLIENT_ID || null, clientSecret: env.GOOGLE_CLIENT_SECRET || null, ...googleSettings(env) },
    biz: bizSettings(env),
    appUrl: (env.PUBLIC_APP_URL || 'https://pm.localhost').replace(/\/+$/, ''),
    tokenKey: env.TOKEN_ENCRYPTION_KEY || null
  };
}

export const redirectUri = (oauth, provider) => `${oauth.appUrl}/connect/${provider}/callback`;
// Biz needs no app registered by hand: pm registers itself with Biz's own OAuth server.
export const oauthReady = (oauth, provider) => (tokenProviders.includes(provider) ? Boolean(oauth.tokenKey) : provider === 'biz'
  ? Boolean(oauth.biz?.webUrl && oauth.biz?.apiUrl && oauth.tokenKey)
  : Boolean(oauth[provider]?.clientId && oauth[provider]?.clientSecret && oauth.tokenKey));

// ---------------------------------------------------------------------------------------------------- encryption

const keyBytes = (key) => {
  if (!key) throw new Error('TOKEN_ENCRYPTION_KEY is not set');
  return createHash('sha256').update(String(key)).digest();
};
const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** AES-256-GCM, stored as "v1.<iv>.<tag>.<ciphertext>". */
export function encryptToken(token, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  const data = Buffer.concat([cipher.update(String(token), 'utf8'), cipher.final()]);
  return ['v1', b64url(iv), b64url(cipher.getAuthTag()), b64url(data)].join('.');
}

export function decryptToken(sealed, key) {
  const [version, iv, tag, data] = String(sealed || '').split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('not an encrypted token');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------------------------------------- state

const sign = (payload, key) => createHmac('sha256', keyBytes(key)).update(payload).digest('base64url');

/** A signed, short-lived `state`, so a callback only counts if pm started that sign-in. Nothing is stored. */
export function createState(provider, key, { returnTo = null, extra = null, now = Date.now() } = {}) {
  // `extra` (Biz's PKCE verifier) is encrypted: the state travels through the provider and must not give it away.
  const payload = b64url(JSON.stringify({ p: provider, n: b64url(randomBytes(12)), e: now + stateLifetimeMs, r: returnTo, ...(extra && { x: encryptToken(JSON.stringify(extra), key) }) }));
  return `${payload}.${sign(payload, key)}`;
}

export function readState(state, provider, key, now = Date.now()) {
  const [payload, signature] = String(state || '').split('.');
  const expected = payload ? sign(payload, key) : '';
  if (!signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    throw new Error('This sign-in link is not from pm. Start again from Accounts.');
  }
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  if (data.p !== provider) throw new Error('This sign-in was for a different service. Start again from Accounts.');
  if (data.e < now) throw new Error('This sign-in took too long. Start again from Accounts.');
  return {
    returnTo: typeof data.r === 'string' && data.r.startsWith('/') && !data.r.startsWith('//') ? data.r : null,
    extra: data.x ? JSON.parse(decryptToken(data.x, key)) : null
  };
}

// -------------------------------------------------------------------------------------------------------- the flow

export function authorizeUrl(provider, oauth, state) {
  const redirect = redirectUri(oauth, provider);
  if (provider === 'github') {
    // `repo` reads private repositories' issues; `read:org` lets organisation repositories show up. `select_account`
    // shows GitHub's account picker, so a second account can be connected without signing out of the first.
    const query = new URLSearchParams({ client_id: oauth.github.clientId, redirect_uri: redirect, scope: 'repo read:org read:user', state, allow_signup: 'false', prompt: 'select_account' });
    return `https://github.com/login/oauth/authorize?${query}`;
  }
  if (provider === 'linear') {
    // `prompt=consent` shows Linear's screen every time, where you can see (and switch) which workspace you're granting.
    // `read,write`: pm reads issues, and moves them (start, done) and assigns them when you start one. `admin` is what Linear
    // requires to make a webhook through its API (live updates); it only takes effect for a workspace admin.
    const query = new URLSearchParams({ client_id: oauth.linear.clientId, redirect_uri: redirect, response_type: 'code', scope: 'read,write,admin', state, prompt: 'consent' });
    return `https://linear.app/oauth/authorize?${query}`;
  }
  const query = new URLSearchParams({ client_id: oauth.clickup.clientId, redirect_uri: redirect, state });
  return `https://app.clickup.com/api?${query}`;
}

/** A stored time in ms, whether ISO ("...Z") or MySQL's "YYYY-MM-DD HH:MM:SS" (always UTC here). */
const utcTime = (value) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(String(value)) ? value : `${String(value).replace(' ', 'T')}Z`);
const expiresAt = (seconds, now = Date.now()) => (seconds ? new Date(now + Number(seconds) * 1000).toISOString() : null);

/** Linear's token endpoint takes a form; it answers with an access token for a day and a refresh token for 30 days. */
async function linearToken(fields, oauth, fetch, what) {
  const body = new URLSearchParams({ ...fields, client_id: oauth.linear.clientId, client_secret: oauth.linear.clientSecret });
  const token = await readJson(await fetch('https://api.linear.app/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString(), signal: AbortSignal.timeout(20_000)
  }), what);
  const scope = Array.isArray(token.scope) ? token.scope.join(',') : token.scope ? String(token.scope).replace(/\s+/g, ',') : null;
  return { token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiresAt(token.expires_in), scope };
}

async function readJson(response, what) {
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.error) {
    throw Object.assign(new Error(`${what}: ${body?.error_description || body?.err || body?.message || body?.error || `HTTP ${response.status}`}`), { status: response.status });
  }
  return body;
}

/**
 * GitHub's token endpoint takes JSON and answers 200 even for a refused code or refresh token (`error` in the body).
 * An OAuth app (or GitHub App) with "expire user authorization tokens" on gives a token for 8 hours plus a refresh
 * token for 6 months, and every refresh hands back a new refresh token; without it, there is neither.
 */
async function githubToken(fields, oauth, fetch, what) {
  const token = await readJson(await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: oauth.github.clientId, client_secret: oauth.github.clientSecret, ...fields }),
    signal: AbortSignal.timeout(20_000)
  }), what);
  return { token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiresAt(token.expires_in), scope: token.scope || null };
}

/** Swaps the callback's code for a token and finds out whose it is. */
export async function completeSignIn(provider, code, oauth, { fetch = globalThis.fetch } = {}) {
  if (!code) throw new Error(`${providerLabels[provider]} did not send a sign-in code`);
  const signal = AbortSignal.timeout(20_000);
  if (provider === 'github') {
    const granted = await githubToken({ code, redirect_uri: redirectUri(oauth, 'github') }, oauth, fetch, 'GitHub sign-in');
    const user = await readJson(await fetch('https://api.github.com/user', {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${granted.token}`, 'User-Agent': 'seferpm' },
      signal
    }), 'GitHub account');
    return {
      token: granted.token,
      refreshToken: granted.refreshToken,
      expiresAt: granted.expiresAt,
      account: { provider, external_id: String(user.id), login: user.login, name: user.name || user.login, avatar_url: user.avatar_url || null, scopes: granted.scope }
    };
  }
  if (provider === 'linear') {
    const granted = await linearToken({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(oauth, 'linear') }, oauth, fetch, 'Linear sign-in');
    const { data, errors } = await readJson(await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${granted.token}` },
      body: JSON.stringify({ query: '{ viewer { id name displayName avatarUrl organization { name urlKey } } }' }),
      signal
    }), 'Linear account');
    if (!data?.viewer) throw new Error(`Linear account: ${errors?.[0]?.message || 'no user'}`);
    const { viewer } = data;
    return {
      ...granted,
      // One account per person per workspace: the same person in two workspaces is two Linear users.
      account: { provider, external_id: viewer.id, login: viewer.displayName || viewer.name, name: viewer.organization?.name || viewer.name, avatar_url: viewer.avatarUrl || null, scopes: granted.scope || 'read,write,admin' }
    };
  }
  const token = await readJson(await fetch('https://api.clickup.com/api/v2/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: oauth.clickup.clientId, client_secret: oauth.clickup.clientSecret, code }),
    signal
  }), 'ClickUp sign-in');
  const auth = { Authorization: `Bearer ${token.access_token}` };
  const { user } = await readJson(await fetch('https://api.clickup.com/api/v2/user', { headers: auth, signal }), 'ClickUp account');
  const teams = await fetch('https://api.clickup.com/api/v2/team', { headers: auth, signal }).then((response) => response.json()).catch(() => null);
  const workspaces = (teams?.teams || []).map((team) => team.name).filter(Boolean);
  return {
    token: token.access_token,
    account: {
      provider, external_id: String(user.id), login: user.username || String(user.id),
      name: workspaces.length ? workspaces.join(', ') : user.username, avatar_url: user.profilePicture || null, scopes: null
    }
  };
}

// --------------------------------------------------------------------------------------------- tokens for a sync

/**
 * The tokens a sync may use for each provider, best first: connected accounts in the order they were added, then the
 * environment token (GITHUB_TOKEN / `gh auth token`, CLICKUP_API_TOKEN) if there is one.
 */
export async function loadCredentials(store, { tokenKey, githubToken, clickupToken, linearToken: linearKey } = {}, { oauth = oauthSettings(), fetch = globalThis.fetch } = {}) {
  const credentials = { github: [], clickup: [], linear: [], jira: [], bitbucket: [], google: [], biz: [] };
  for (const account of await store.listAccounts({ withTokens: true })) {
    // A disabled account is kept but not used: no sync, pinned project or pull request check reads with it.
    if (account.disabled) continue;
    let token = null;
    let problem = null;
    const refreshable = canRenew(account);
    try {
      token = decryptToken(account.token_encrypted, tokenKey);
      if (account.token_expires_at && utcTime(account.token_expires_at) - Date.now() < refreshMarginMs) {
        try {
          token = await renewToken(store, account, { tokenKey, oauth, fetch });
        } catch (error) {
          // A hiccup at the provider (or a network blip) is not a reason to give up on a token that still works.
          if (!error.transient || utcTime(account.token_expires_at) <= Date.now()) throw error;
        }
      }
    } catch (error) {
      problem = error.transient
        ? `${providerLabels[account.provider]} ${account.login}'s token could not be renewed just now (${error.message}); pm tries again at the next sync`
        : error.renew
        ? `${providerLabels[account.provider]} ${account.login} needs connecting again (${error.message})`
        : `can't read the token for ${providerLabels[account.provider]} ${account.login}; reconnect it (TOKEN_ENCRYPTION_KEY changed?)`;
      token = null;
      // Remember it, so Accounts shows that this one needs connecting again without anyone having to ask.
      if (error.renew && !error.transient && account.status !== 'needs_reconnect') store.setAccountStatus?.(account.id, 'needs_reconnect', problem)?.catch?.(() => {});
    }
    credentials[account.provider]?.push({
      accountId: account.id, label: account.login, token, problem, scopes: account.scopes || null, user: { id: account.external_id, login: account.login },
      // When the provider turns a token down early (revoked, or expired sooner than it said), a read swaps it for a new one once.
      ...(refreshable && { renew: (rejected) => renewToken(store, account, { tokenKey, oauth, fetch, rejected }) })
    });
  }
  if (githubToken) credentials.github.push({ accountId: null, label: 'GITHUB_TOKEN', token: githubToken });
  if (clickupToken) credentials.clickup.push({ accountId: null, label: 'CLICKUP_API_TOKEN', token: clickupToken });
  if (linearKey) credentials.linear.push({ accountId: null, label: 'LINEAR_API_KEY', token: linearKey });
  return credentials;
}

// One renewal per account at a time: Linear and GitHub rotate the refresh token, so two at once would race.
const renewals = new Map();
const renewable = ['github', 'linear', 'biz', 'google'];
const canRenew = (account) => renewable.includes(account.provider) && Boolean(account.refresh_token_encrypted);

/**
 * Swaps an expiring token for a new pair and saves it. Errors carry `renew` so the message says to reconnect, or
 * `transient` when the provider could not be reached or had a problem of its own (the refresh token is still good).
 * `rejected` is a token the provider just refused: a newer one already saved by someone else is used instead.
 */
export function renewToken(store, account, { tokenKey, oauth = oauthSettings(), fetch = globalThis.fetch, rejected = null }) {
  if (renewals.has(account.id)) return renewals.get(account.id);
  const renewal = (async () => {
    if (!canRenew(account)) throw Object.assign(new Error('the token expired'), { renew: true });
    // Another sync, a webhook or a write may have renewed this token while we waited. A refresh token works once, so
    // look again before spending the one we were handed.
    const latest = (await store.listAccounts({ provider: account.provider, withTokens: true })).find((item) => item.id === account.id) || account;
    const saved = decryptToken(latest.token_encrypted, tokenKey);
    const stale = rejected ? saved === rejected : latest.token_expires_at && utcTime(latest.token_expires_at) - Date.now() < refreshMarginMs;
    if (!stale) return saved;
    const refreshToken = decryptToken(latest.refresh_token_encrypted, tokenKey);
    let fresh;
    try {
      fresh = account.provider === 'google'
        ? await refreshGoogleToken(refreshToken, { oauth, fetch })
        : account.provider === 'biz'
        ? await refreshBizToken(refreshToken, { oauth, clientId: latest.oauth_client_id, fetch })
        : account.provider === 'github'
        ? await githubToken({ grant_type: 'refresh_token', refresh_token: refreshToken }, oauth, fetch, 'GitHub')
        : await linearToken({ grant_type: 'refresh_token', refresh_token: refreshToken }, oauth, fetch, 'Linear');
    } catch (error) {
      throw Object.assign(error, { renew: true, transient: error.status === undefined || error.status >= 500 });
    }
    await store.updateAccountTokens(account.id, {
      token_encrypted: encryptToken(fresh.token, tokenKey),
      refresh_token_encrypted: fresh.refreshToken ? encryptToken(fresh.refreshToken, tokenKey) : latest.refresh_token_encrypted,
      token_expires_at: fresh.expiresAt ? fresh.expiresAt.slice(0, 19).replace('T', ' ') : null
    });
    return fresh.token;
  })().finally(() => renewals.delete(account.id));
  renewals.set(account.id, renewal);
  return renewal;
}

/**
 * Who a token belongs to ({ id, login }), for "only what's assigned to me". Connected accounts already know; an
 * environment token is asked once per sync.
 */
export async function identify(provider, credential, fetch = globalThis.fetch) {
  if (credential.user) return credential.user;
  const signal = AbortSignal.timeout(20_000);
  if (provider === 'github') {
    const user = await readJson(await fetch('https://api.github.com/user', {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${credential.token}`, 'User-Agent': 'seferpm' }, signal
    }), `GitHub ${credential.label}`);
    credential.user = { id: String(user.id), login: user.login };
  } else if (provider === 'jira') {
    const { jiraRequest } = await import('./sources/jira.js');
    const me = await jiraRequest(credential.token, '/myself', { fetch, what: `Jira ${credential.label}` });
    credential.user = { id: me.accountId, login: me.emailAddress || me.displayName };
  } else if (provider === 'bitbucket') {
    const { bitbucketRequest } = await import('./sources/bitbucket.js');
    const me = await bitbucketRequest(credential.token, '/user', { fetch, what: `Bitbucket ${credential.label}` });
    credential.user = { id: me.account_id || me.uuid, login: me.nickname || me.display_name };
  } else if (provider === 'linear') {
    const { data } = await readJson(await fetch('https://api.linear.app/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: String(credential.token).startsWith('lin_api_') ? credential.token : `Bearer ${credential.token}` },
      body: JSON.stringify({ query: '{ viewer { id displayName url } }' }), signal
    }), `Linear ${credential.label}`);
    credential.user = { id: data.viewer.id, login: data.viewer.displayName, url: data.viewer.url };
  } else {
    const token = String(credential.token);
    const { user } = await readJson(await fetch('https://api.clickup.com/api/v2/user', {
      headers: { Authorization: token.startsWith('pk_') ? token : `Bearer ${token}` }, signal
    }), `ClickUp ${credential.label}`);
    credential.user = { id: String(user.id), login: user.username || String(user.id) };
  }
  return credential.user;
}

// ------------------------------------------------------------------------------------------ is an account working?

/** Asks the provider who the token belongs to: the cheapest call that fails when the token is revoked, expired or turned down. */
async function probe(account, token, { oauth, fetch }) {
  const signal = AbortSignal.timeout(20_000);
  if (account.provider === 'google') {
    return readJson(await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token}` }, signal }), 'Google');
  }
  if (account.provider === 'biz') {
    return readJson(await fetch(`${oauth.biz.apiUrl}/v1/oauth/userinfo`, { headers: { Authorization: `Bearer ${token}` }, signal }), 'Biz');
  }
  return identify(account.provider, { token, label: account.login }, fetch);
}

/**
 * Tests a connected account's token against its provider, renewing it first when it is about to expire (or was just turned
 * down), and remembers the answer. Resolves to `{ status, message }`: 'ok' (it works), 'needs_reconnect' (the provider
 * refuses the token, or it can't be read: sign in again) or 'unreachable' (the provider could not be asked; nothing is
 * remembered, since that says nothing about the account).
 */
export async function checkAccount(store, accountId, { tokenKey, oauth = oauthSettings(), fetch = globalThis.fetch } = {}) {
  const account = (await store.listAccounts({ withTokens: true })).find((item) => item.id === Number(accountId));
  if (!account) return null;
  const name = `${providerLabels[account.provider]} ${account.login}`;
  const finish = async (status, message = null) => {
    if (status !== 'unreachable') await store.setAccountStatus(account.id, status, message);
    return { status, message };
  };
  let token;
  try {
    token = decryptToken(account.token_encrypted, tokenKey);
  } catch {
    return finish('needs_reconnect', `${name}'s token can't be read; connect it again (TOKEN_ENCRYPTION_KEY changed?)`);
  }
  const renew = (rejected) => renewToken(store, account, { tokenKey, oauth, fetch, rejected });
  const refused = (error) => (error.renew && !error.transient) || [401, 403].includes(error.status) || (account.provider === 'linear' && error.status === 400);
  try {
    if (canRenew(account) && account.token_expires_at && utcTime(account.token_expires_at) - Date.now() < refreshMarginMs) token = await renew();
    try {
      await probe(account, token, { oauth, fetch });
    } catch (error) {
      // Turned down early: a token that can be renewed gets one more try with a new one.
      if (error.status !== 401 || !canRenew(account)) throw error;
      token = await renew(token);
      await probe(account, token, { oauth, fetch });
    }
    return finish('ok');
  } catch (error) {
    if (refused(error)) return finish('needs_reconnect', `${name} needs connecting again (${error.message})`);
    return finish('unreachable', `Could not reach ${providerLabels[account.provider]} to check ${account.login}: ${error.message}`);
  }
}

/** A project pinned to an account uses only that one; otherwise every token is tried until one can read it. */
export function credentialsFor(project, provider, credentials) {
  const pinned = project[`${provider}_account_id`];
  if (pinned) return credentials[provider].filter((credential) => credential.accountId === Number(pinned));
  return credentials[provider];
}

/** Runs `read(token, credential)` with each token in turn, moving on when access is refused or the thing is not found. */
export async function readWithCredentials(candidates, read, { what }) {
  if (!candidates.length) throw new Error(`${what}: no account can read it. Connect one (or switch a disabled one back on) under Accounts`);
  const failures = [];
  for (const candidate of candidates) {
    if (!candidate.token) {
      failures.push(candidate.problem);
      continue;
    }
    try {
      return await read(candidate.token, candidate);
    } catch (error) {
      let failure = error;
      // The provider turned the token down: if it can be renewed, do that and read again once.
      if (error.status === 401 && candidate.renew) {
        try {
          candidate.token = await candidate.renew(candidate.token);
          return await read(candidate.token, candidate);
        } catch (retry) {
          // A refresh token the provider refuses means the account has to be connected again; a hiccup is thrown as is.
          failure = retry.renew && !retry.transient ? Object.assign(new Error(`needs connecting again (${retry.message})`), { status: 401, renew: true }) : retry;
        }
      }
      if (![401, 403, 404].includes(failure.status)) throw failure;
      failures.push(`${candidate.label}: ${failure.message}${failure.status === 401 && !failure.renew ? ' (connect it again under Accounts)' : ''}`);
    }
  }
  throw new Error(failures.length === 1 ? failures[0] : `${what}: no account could read it (${failures.join('; ')})`);
}
