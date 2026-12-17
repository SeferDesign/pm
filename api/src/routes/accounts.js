import { authorizeUrl, checkAccount, completeSignIn, createState, encryptToken, githubTokenId, isTokenAccount, oauthReady, providerLabels, providers, readState, redirectUri, tokenProviders } from '../accounts.js';
import { bizAuthorizeUrl, bizEnvironments, bizRedirect, completeBizSignIn, createPkce, ensureBizClient } from '../biz.js';
import { completeGoogleSignIn, defaultGoogleRedirect, googleAuthorizeUrl, googleRedirect } from '../google.js';
import { isDatabaseUnavailable } from '../db/pool.js';
import { bitbucketCredential, bitbucketRequest } from '../sources/bitbucket.js';
import { jiraCredential, jiraRequest, normalizeSite } from '../sources/jira.js';
import { listBitbucketRepos, listClickupLocations, listClickupWorkspaces, listGithubOwners, listGithubRepos, listJiraLocations, listLinearInitiatives, listLinearLimits, listLinearLocations, listLinearProjects } from '../directory.js';
import { syncCalendars } from '../planning/service.js';
import { workflowNotices } from '../workflows/notices.js';
import { fail, text } from './inputs.js';

export function accountsRoutes({ agentStatus, credentialsNow, fetch, findProject, makeRepo, oauth, prepareRepo, repoLabel, settings, store, sync, useBiz, v1, webhooks }) {
  // -------------------------------------------------------------------------------------------------------- accounts

  const findProvider = (name) => (providers.includes(name) ? name : fail(404, `Accounts are for ${providers.join(', ')}`));
  const environmentTokens = { github: settings.githubToken, clickup: settings.clickupToken, linear: settings.linearToken, jira: null, bitbucket: null, google: null, biz: null };
  v1.get('/accounts', async (req, res) => {
    await useBiz();
    const status = (provider) => ({
      ...(provider === 'biz' && { environment: oauth.biz.environment, environments: oauth.biz.environment === 'custom' ? ['custom'] : Object.keys(bizEnvironments()), web_url: oauth.biz.webUrl }),
      oauth: oauthReady(oauth, provider),
      // Jira and Bitbucket connect with an API token pasted in, not a sign-in page. GitHub also can (a personal access token).
      ...(tokenProviders.includes(provider) && { token_connect: true }),
      ...(provider === 'github' && { token_option: true }),
      redirect_uri: provider === 'google' ? (oauth.google?.redirectUri || defaultGoogleRedirect) : redirectUri(oauth, provider),
      environment_token: Boolean(environmentTokens[provider])
    });
    res.json({ accounts: (await store.listAccounts()).map((account) => ({ ...account, token: isTokenAccount(account) })), providers: Object.fromEntries(providers.map((provider) => [provider, status(provider)])) });
  });
  // Starts a sign-in: returns the provider's page to send the browser to.
  v1.post('/accounts/:provider/authorize', async (req, res) => {
    const provider = findProvider(req.params.provider);
    if (tokenProviders.includes(provider)) fail(400, `${providerLabels[provider]} connects with an API token: send it to /accounts/${provider}/token`);
    if (provider === 'biz') await useBiz();
    if (!oauthReady(oauth, provider)) {
      const prefix = provider.toUpperCase();
      fail(409, `${providerLabels[provider]} sign-in is not set up. Set ${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET in .env and restart (see docs/accounts.md)`);
    }
    if (provider === 'biz') {
      // Biz: register pm with Biz's OAuth server if it hasn't yet, then send you to Biz's approval page (with PKCE).
      // It returns to the address you are using pm at (`origin`), so signing in works from other devices too.
      const redirect = bizRedirect(oauth, text(req.body?.origin));
      const clientId = await ensureBizClient(store, oauth, { fetch, redirect }).catch((error) => fail(502, error.message));
      const { verifier, challenge } = createPkce();
      const state = createState(provider, oauth.tokenKey, { returnTo: text(req.body?.return_to), extra: { verifier, redirect, clientId } });
      return res.json({ url: bizAuthorizeUrl(oauth, { clientId, state, challenge, redirect }), redirect_uri: redirect });
    }
    if (provider === 'google') {
      // Google returns to localhost or your Tailscale address (never pm.loc, which it refuses); see docs/planning.md.
      const redirect = googleRedirect(oauth, text(req.body?.origin));
      const state = createState(provider, oauth.tokenKey, { returnTo: text(req.body?.return_to), extra: { redirect } });
      return res.json({ url: googleAuthorizeUrl(oauth, { state, redirect }), redirect_uri: redirect });
    }
    const state = createState(provider, oauth.tokenKey, { returnTo: text(req.body?.return_to) });
    return res.json({ url: authorizeUrl(provider, oauth, state), redirect_uri: redirectUri(oauth, provider) });
  });
  // Finishes a sign-in with the code the provider sent back to the web app.
  // Jira: connects a site with an email and an API token (made at id.atlassian.com/manage-profile/security/api-tokens).
  v1.post('/accounts/jira/token', async (req, res) => {
    if (!oauth.tokenKey) fail(409, 'Set TOKEN_ENCRYPTION_KEY first: account tokens are kept encrypted');
    const site = normalizeSite(req.body?.site) || fail(400, 'Say which Jira site, such as acme.atlassian.net');
    const email = text(req.body?.email) || fail(400, 'Jira needs the email address of the account');
    const apiToken = text(req.body?.token) || fail(400, 'Jira needs an API token');
    const credential = jiraCredential({ site, email, token: apiToken });
    const me = await jiraRequest(credential, '/myself', { fetch, what: `Jira ${site}` })
      .catch((error) => fail([401, 403].includes(error.status) ? 400 : 502, [401, 403].includes(error.status) ? `Jira did not accept that email and API token for ${site}` : error.message));
    const saved = await store.saveAccount({
      provider: 'jira', external_id: String(me.accountId), login: email, name: site, avatar_url: me.avatarUrls?.['48x48'] || null, scopes: null,
      token_encrypted: encryptToken(credential, oauth.tokenKey), refresh_token_encrypted: null, token_expires_at: null
    });
    sync({ sources: ['jira'] }).catch(() => {});
    res.status(201).json({ account: saved });
  });
  // Bitbucket: connects with the Atlassian email and an API token with scopes (Bitbucket's REST API takes them as Basic auth).
  v1.post('/accounts/bitbucket/token', async (req, res) => {
    if (!oauth.tokenKey) fail(409, 'Set TOKEN_ENCRYPTION_KEY first: account tokens are kept encrypted');
    const email = text(req.body?.email) || fail(400, 'Bitbucket needs the email address of your Atlassian account');
    const apiToken = text(req.body?.token) || fail(400, 'Bitbucket needs an API token');
    const credential = bitbucketCredential({ email, token: apiToken });
    const me = await bitbucketRequest(credential, '/user', { fetch, what: 'Bitbucket' })
      .catch((error) => fail([401, 403].includes(error.status) ? 400 : 502,
        error.status === 401 ? 'Bitbucket did not accept that email and API token (use an API token with scopes, with the Bitbucket app)'
        : error.status === 403 ? `Bitbucket accepted the token but it may not read your profile (${error.message}); give it the read:user:bitbucket scope`
        : error.message));
    const saved = await store.saveAccount({
      provider: 'bitbucket', external_id: String(me.account_id || me.uuid), login: email, name: me.display_name || me.nickname || email,
      avatar_url: me.links?.avatar?.href || null, scopes: null,
      token_encrypted: encryptToken(credential, oauth.tokenKey), refresh_token_encrypted: null, token_expires_at: null
    });
    res.status(201).json({ account: saved });
  });
  // GitHub, without the OAuth app: a personal access token, for repositories of an organisation that does not let pm's app in. Each
  // token is its own account (a fine-grained token covers one owner, so one person may have several); `account` (an id) gives an
  // existing token account a new token instead, and `name` says what it is for ("Acme Corp").
  v1.post('/accounts/github/token', async (req, res) => {
    if (!oauth.tokenKey) fail(409, 'Set TOKEN_ENCRYPTION_KEY first: account tokens are kept encrypted');
    const token = text(req.body?.token) || fail(400, 'GitHub needs a personal access token');
    const existing = req.body?.account ? await store.getAccount(req.body.account) : null;
    if (req.body?.account && (!existing || existing.provider !== 'github' || !isTokenAccount(existing))) fail(404, 'That is not a GitHub token account');
    const user = await fetch('https://api.github.com/user', {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm' }, signal: AbortSignal.timeout(20_000)
    }).then(async (response) => {
      const body = await response.json().catch(() => null);
      if (!response.ok) throw Object.assign(new Error(body?.message || `HTTP ${response.status}`), { status: response.status });
      return body;
    }).catch((error) => fail(error.status === 401 ? 400 : 502, error.status === 401 ? 'GitHub did not accept that token. Copy it again, and check it has not expired or been revoked' : `GitHub: ${error.message}`));
    if (existing && existing.login !== user.login) fail(400, `That token belongs to ${user.login}, not ${existing.login}. Add it as a new account instead`);
    const externalId = existing ? existing.external_id : githubTokenId(token);
    // The same token again is the same account: it keeps the name it was given.
    const known = existing || (await store.listAccounts({ provider: 'github' })).find((account) => account.external_id === externalId);
    const saved = await store.saveAccount({
      provider: 'github', external_id: externalId, login: user.login,
      name: text(req.body?.name) || known?.name || user.name || user.login, avatar_url: user.avatar_url || null, scopes: null,
      token_encrypted: encryptToken(token, oauth.tokenKey), refresh_token_encrypted: null, token_expires_at: null
    });
    sync({ sources: ['github'] }).catch(() => {});
    res.status(201).json({ account: { ...saved, token: true } });
  });
  // What a connected Bitbucket account can see.
  v1.get('/accounts/bitbucket/repos', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listBitbucketRepos(credentials.bitbucket, { fetch, refresh: req.query.refresh === 'true' }));
  });
  v1.post('/accounts/:provider/callback', async (req, res) => {
    const provider = findProvider(req.params.provider);
    if (tokenProviders.includes(provider)) fail(400, `${providerLabels[provider]} has no sign-in page: connect it with an API token`);
    if (provider === 'biz') await useBiz();
    if (!oauthReady(oauth, provider)) fail(409, `${providerLabels[provider]} sign-in is not set up`);
    let returnTo;
    let extra;
    try {
      ({ returnTo, extra } = readState(req.body?.state, provider, oauth.tokenKey));
    } catch (error) {
      fail(400, error.message);
    }
    const { token, refreshToken, expiresAt, account } = await (provider === 'google'
      ? completeGoogleSignIn(text(req.body?.code), { oauth, fetch, redirect: extra?.redirect || oauth.google.redirectUri })
      : provider === 'biz'
      ? completeBizSignIn(text(req.body?.code), {
        oauth, fetch, verifier: extra?.verifier, clientId: extra?.clientId, redirect: extra?.redirect
      })
      : completeSignIn(provider, text(req.body?.code), oauth, { fetch })).catch((error) => fail(502, error.message));
    const saved = await store.saveAccount({
      ...account,
      token_encrypted: encryptToken(token, oauth.tokenKey),
      refresh_token_encrypted: refreshToken ? encryptToken(refreshToken, oauth.tokenKey) : null,
      token_expires_at: expiresAt ? expiresAt.slice(0, 19).replace('T', ' ') : null
    });
    if (provider === 'google') await syncCalendars({ store, credentials: await credentialsNow(), fetch }).catch(() => {});
    else if (provider !== 'biz') sync({ sources: [provider] }).catch(() => {});
    // A newly connected Linear workspace gets its live-updates webhook straight away (when this pm is reachable from the internet).
    if (provider === 'linear') webhooks.autoCreateLinear({ loadCredentials: credentialsNow }).catch(() => {});
    res.status(201).json({ account: saved, return_to: returnTo });
  });
  // What the connected accounts (and fallback tokens) can see, for the project form's pickers.
  v1.get('/accounts/github/repos', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listGithubRepos(credentials.github, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // Where the connected GitHub accounts can make a repository: each one's own account, then its organizations.
  v1.get('/accounts/github/owners', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listGithubOwners(credentials.github, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // Makes a GitHub repository: { name, owner?, private?, description?, account?, project? }. Empty, and private unless `private` is
  // false. `owner` is an organization (or the account's own login; left out, the account's own). `account` (an id or login) says
  // which connected GitHub account makes it; otherwise each is tried. `project` (an id or slug) also makes that project follow it.
  v1.post('/github/repos', async (req, res) => {
    const body = req.body || {};
    const project = body.project !== undefined && body.project !== null && body.project !== '' ? await findProject(body.project) : null;
    const plan = await prepareRepo(body);
    const repo = await makeRepo(plan);
    let followed = null;
    if (project) {
      try {
        // The project may have changed while GitHub was answering: add to what it has now, once.
        const repos = (await findProject(project.id)).github_repos || [];
        followed = await store.updateProject(project.id, { github_repos: repos.includes(repo.full_name) ? repos : [...repos, repo.full_name] });
      } catch (error) {
        // The repository exists whatever happens here, so say where it is rather than lose it.
        fail(isDatabaseUnavailable(error) ? 503 : error.status || 500, `${error.message} (${repoLabel(repo)} ${repo.url} was made; add it to the project's repositories in its settings)`);
      }
      sync({ sources: ['github'] }).catch(() => {});
    }
    res.status(201).json({ repo, project: followed, message: `Made ${repoLabel(repo)}${followed ? ` and added it to ${followed.name}` : ''}` });
  });
  v1.get('/accounts/clickup/locations', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listClickupLocations(credentials.clickup, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // The ClickUp workspaces a client can be tied to.
  v1.get('/accounts/clickup/workspaces', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listClickupWorkspaces(credentials.clickup, { fetch, refresh: req.query.refresh === 'true' }));
  });
  v1.get('/accounts/linear/locations', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listLinearLocations(credentials.linear, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // The Jira projects the connected accounts can see.
  v1.get('/accounts/jira/locations', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listJiraLocations(credentials.jira, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // The Linear initiatives a client can be tied to, each with the short ids of its projects (so a project picker can put those first).
  v1.get('/accounts/linear/initiatives', async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listLinearInitiatives(credentials.linear, { fetch, refresh: req.query.refresh === 'true' }));
  });
  // Which Linear projects and initiatives pm is tied to: every project and initiative the connected Linear accounts can
  // see, with the pm projects that follow each project (or its team), the pm client tied to each initiative, and, for a
  // project not followed yet, the client its initiative is tied to (so a new pm project can start with it), and each workspace's
  // plan and limits (`limits`).
  v1.get('/linear/overview', async (req, res) => {
    const credentials = await credentialsNow();
    const refresh = req.query.refresh === 'true';
    if (!credentials.linear.length) return res.json({ connected: false, projects: [], initiatives: [], limits: [], problems: [] });
    const [found, foundInitiatives, foundLimits, ours, clients] = await Promise.all([
      listLinearProjects(credentials.linear, { fetch, refresh }),
      listLinearInitiatives(credentials.linear, { fetch, refresh }),
      listLinearLimits(credentials.linear, { fetch, refresh }),
      store.listProjects({ status: 'all' }),
      store.listClients({ status: 'all' })
    ]);
    const mention = (project) => ({ id: project.id, slug: project.slug, name: project.name, status: project.status, client_slug: project.client_slug, client_name: project.client_name });
    const targets = (project, kind) => (project.linear_targets || []).filter((target) => typeof target === 'object' && target.kind === kind);
    const tiedClients = new Map(clients.filter((client) => client.linear_initiative).map((client) => [client.linear_initiative.id, client]));
    const clientMention = (client) => (client ? { id: client.id, slug: client.slug, name: client.name, color: client.color ?? null } : null);
    const projects = found.projects.map((project) => {
      const followedBy = ours.filter((own) => targets(own, 'project').some((target) => target.id === project.slug_id));
      const viaTeam = followedBy.length ? [] : ours.filter((own) => (!own.linear_account_id || own.linear_account_id === project.account_id)
        && targets(own, 'team').some((target) => project.teams.some((team) => team.key === target.id)));
      const suggested = followedBy.length ? null : project.initiatives.map((initiative) => tiedClients.get(initiative.id)).find(Boolean);
      return { ...project, pm_projects: followedBy.map(mention), via_team: viaTeam.map(mention), suggested_client: clientMention(suggested) };
    });
    const initiatives = foundInitiatives.initiatives.map((initiative) => ({
      id: initiative.id, name: initiative.name, url: initiative.url, status: initiative.status, color: initiative.color, project_count: initiative.project_ids.length,
      account_id: initiative.account_id, account: initiative.account, client: clientMention(tiedClients.get(initiative.id))
    }));
    res.json({ connected: true, projects, initiatives, limits: foundLimits.limits, problems: [...new Set([...found.problems, ...foundInitiatives.problems, ...foundLimits.problems])] });
  });
  v1.delete('/accounts/:id', async (req, res) => {
    const account = (await store.getAccount(req.params.id)) || fail(404, 'Account not found');
    await store.deleteAccount(account.id);
    sync({ sources: [account.provider] }).catch(() => {});
    res.status(204).end();
  });
  /** Tests the account's token with its provider and remembers whether it works. */
  async function testAccount(account) {
    if (!oauth.tokenKey) fail(409, 'Set TOKEN_ENCRYPTION_KEY first: account tokens are kept encrypted');
    await useBiz();
    return checkAccount(store, account.id, { tokenKey: oauth.tokenKey, oauth, fetch });
  }
  const foundAccount = async (id) => (await store.getAccount(id)) || fail(404, 'Account not found');
  // Is the connection still good? Asks the provider, and shows the answer under Accounts.
  v1.post('/accounts/:id/check', async (req, res) => {
    const account = await foundAccount(req.params.id);
    const result = await testAccount(account);
    res.json({ account: await store.getAccount(account.id), ...result });
  });
  // Switches an account off: pm keeps it but stops reading and writing with it, until it is enabled again.
  v1.post('/accounts/:id/disable', async (req, res) => {
    const account = await foundAccount(req.params.id);
    await store.setAccountDisabled(account.id, true);
    sync({ sources: [account.provider] }).catch(() => {});
    res.json({ account: await store.getAccount(account.id) });
  });
  // Switches it back on, but only if it still works. When it does not, it stays off and says so (`working: false`): the client
  // goes on to the reconnect flow (the provider's sign-in, or a new API token for Jira).
  v1.post('/accounts/:id/enable', async (req, res) => {
    const account = await foundAccount(req.params.id);
    const result = await testAccount(account);
    if (result.status === 'unreachable') fail(502, result.message);
    const working = result.status === 'ok';
    if (working) {
      await store.setAccountDisabled(account.id, false);
      sync({ sources: [account.provider] }).catch(() => {});
    }
    res.json({ account: await store.getAccount(account.id), working, ...result });
  });
  /** Turns `github_account` / `clickup_account` (an id or login, or empty for "any account") into account ids. */
  // Who is signed in, for clients that need the person's name (the Mac app labels your side of a recorded call with it). The shared
  // access token belongs to no one, so it gets no user.
  v1.get('/me', async (req, res) => {
    const user = req.authUserId ? await store.getUserProfile(req.authUserId) : null;
    if (!user) return res.json({ user: null });
    const name = [user.first_name, user.last_name].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
    res.json({ user: { id: user.id, email: user.email, first_name: user.first_name || '', last_name: user.last_name || '', name } });
  });
  v1.get('/overview', async (req, res) => {
    const [counts, projects, focus, active, sync, agent, agents, assigned, workflows] = await Promise.all([
      store.taskCounts(),
      store.listProjects({ status: 'active' }),
      store.listTasks({ focus: true, limit: 50 }),
      store.listTasks({ state: 'active', limit: 50 }),
      store.listSyncRuns(),
      agentStatus(),
      store.listTasks({ agents: true, limit: 50 }),
      store.listTasks({ assigned: true, limit: 50 }),
      workflowNotices(store)
    ]);
    res.json({ counts, projects, focus, active, sync, agent, agents, assigned, workflows });
  });
}
