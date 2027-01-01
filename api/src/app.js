import { createAiReviews } from './ai-reviews.js';
import { MySqlStore, agentApps, defaultAgentApp, defaultResearchApp, researchApps, sqlTime } from './db/store.js';
import { readClickupArtifacts } from './clickup-artifacts.js';
import { appVersion } from './version.js';
import { apiLevel, clientLevelMiddleware, minClientLevel } from './client-level.js';
import { bizEndpoints } from './biz.js';
import { changesData, changesSearch, pulse as sharedPulse } from './pulse.js';
import { createAuthRouter } from './routing/auth.js';
import { createAuthenticationMiddleware } from './routing/authentication.js';
import { createGithubRepo } from './github-repos.js';
import { createMcpHttpHandler } from '@seferpm/mcp/src/http.js';
import { createOAuthRouters, oauthPublicCors, scopeAllowsMethod } from './routing/oauth/routes.js';
import { createAccessMiddleware } from './routing/access.js';
import { createOriginProtection, createRateLimiters } from './routing/security.js';
import { createWebhooks, webhookSources } from './webhooks.js';
import { credentialsFor, loadCredentials, oauthSettings, providerLabels, providers, readWithCredentials } from './accounts.js';
import express from 'express';
import { followUpPrompt, followUps, pullRequestDetails } from './pulls.js';
import { forgetDirectory } from './directory.js';
import helmet from 'helmet';
import { isDatabaseUnavailable } from './db/pool.js';
import { promptFor } from './launch.js';
import { launchRound, roundThreads } from './branch-round.js';
import { runSync, syncSettings } from './sync.js';
import { settingsRoutes } from './routes/settings.js';
import { accountsRoutes } from './routes/accounts.js';
import { clientsRoutes } from './routes/clients.js';
import { projectsRoutes } from './routes/projects.js';
import { imageStorageFromEnv } from './images.js';
import { imagesRoutes } from './routes/images.js';
import { linkPreviewRoutes } from './routes/link-previews.js';
import { createLinkPreviews } from './link-previews.js';
import { notesRoutes } from './routes/notes.js';
import { clientPauseRoutes } from './routes/client-pause.js';
import { workflowsRoutes } from './routes/workflows.js';
import { scopeRoutes } from './routes/scope.js';
import { recommendationRoutes } from './routes/recommendations.js';
import { attentionRoutes } from './routes/attention.js';
import { emailRoutes } from './routes/email.js';
import { notificationsRoutes } from './routes/notifications.js';
import { createNotifier } from './notifications/service.js';
import { createScheduler } from './schedules.js';
import { createAutoPlanner } from './planning/auto.js';
import { tasksRoutes } from './routes/tasks.js';
import { wrapUpRoutes } from './routes/wrap-up.js';
import { usageRoutes } from './routes/usage.js';
import { systemRoutes } from './routes/system.js';
import { designToolSummary, readDesignTools } from './design.js';

import { createAgentHosts } from './agent-hosts.js';
import { claimRoutes } from './routes/claim.js';
import { HttpError, defaultClickupLinks, defaultLinearLinks, fail, newRepoInput, text } from './routes/inputs.js';

export { clickupLinkTargets } from './routes/inputs.js';

// Paths under /v1 whose answers no cache may keep.
const secretPaths = /^\/(auth|oauth|mcp|webhooks)(\/|$)/i;

export function createApp({
  store = new MySqlStore(),
  apiAccessToken = process.env.API_ACCESS_TOKEN,
  otpSecretEncryptionKey = process.env.OTP_SECRET_ENCRYPTION_KEY,
  sessionCookieDomain = process.env.SESSION_COOKIE_DOMAIN,
  sendResetEmail,
  webAuthn,
  publicAppUrl = process.env.PUBLIC_APP_URL,
  // Other addresses the same pm is known by (PM_WEB_URLS, comma separated), such as the cloud one when this is the local stack, so links to it still read as pm's own.
  otherWebUrls = process.env.PM_WEB_URLS,
  publicApiUrl = process.env.PUBLIC_API_URL,
  buildEnv = process.env.BUILD_ENV,
  rateLimits = {},
  // Counts failed password sign-ins for each account (see routing/security.js); the default is made by the auth router.
  loginThrottle,
  webhookDebounceMs = 2000,
  // Where the MCP endpoint makes its API calls: this same server, with the caller's own credential.
  mcpApiUrl = `http://127.0.0.1:${process.env.PORT || 3000}/v1`,
  settings = syncSettings(),
  // What tells clients something changed, and whether one is open (see pulse.js); the timed sync shares it.
  pulse = sharedPulse,
  sync: runSource = (options) => runSync(store, { settings, ...options }),
  oauth = oauthSettings(),
  fetch = globalThis.fetch,
  // Finds what is worth telling and sends it (notifications/); the server also runs it on a timer.
  notifier = createNotifier({ store, fetch, settings, oauth, pulse, appUrl: publicAppUrl }),
  google = undefined,
  // Gmail, for email on Needs Me (gmail.js); tests give their own.
  gmail = undefined,
  // Where pasted pictures are kept (images.js): S3 and CloudFront in the cloud, the database otherwise.
  images = imageStorageFromEnv(store),
  // Reads the Open Graph card of a link on a task, and its picture (link-previews.js); the demo data answers for its made-up sites.
  linkPreviews = createLinkPreviews(fetch === globalThis.fetch ? {} : { fetch }),
  // Answers for the demo data's made-up pull requests and comments (demo-data.js); null otherwise.
  demo = null,
  // Reads what is attached to a ClickUp task (clickup-artifacts.js) in place of ClickUp; the demo data has made-up attachments.
  clickupArtifacts = undefined,
  // The newest release on GitHub, for clients that say when they are behind it (release.js). Only the running server reads it.
  latestRelease = { current: () => null },
  corsAllowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean),
  trustProxy = process.env.TRUST_PROXY === '1' ? 1 : false
} = {}) {
  // A sync that finishes is a change clients should read, whoever started it (a webhook, a button, a write).
  const sync = async (options) => {
    try {
      return await runSource(options);
    } finally {
      pulse.synced();
      pulse.bump();
    }
  };
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false, strictTransportSecurity: buildEnv === 'prod' }));
  app.use('/v1', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // A write that went through is a change for every client; req.path is relative to this mount.
    res.once('finish', () => { if (!res.locals.unchanged && changesData(req.method, req.path, res.statusCode)) pulse.bump({ search: changesSearch(req.path) }); });
    return next();
  });
  // A webhook is signed over its exact bytes, so the raw body is kept for those.
  const readJson = express.json({ limit: '1mb', verify: (req, _res, buf) => { if (req.path.startsWith('/v1/webhooks/')) req.rawBody = buf; } });
  // A picture (images.js) arrives as base64 in JSON: up to 5 MB of it, which is about 7 MB of text.
  const readImageJson = express.json({ limit: '8mb' });
  app.use((req, res, next) => (req.path === '/v1/images' ? readImageJson : readJson)(req, res, next));

  // Discovery, registration, token and revocation endpoints are open to any origin; see oauthPublicCors.
  app.use(oauthPublicCors);

  // The web app is served from another host than the API in the cloud.
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && corsAllowedOrigins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    res.vary('Origin');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  });

  const limiters = createRateLimiters(rateLimits);
  app.use('/v1', createOriginProtection(corsAllowedOrigins));
  app.use('/v1', clientLevelMiddleware);
  app.use('/v1/auth', limiters.auth);
  app.use(['/v1/oauth/register', '/v1/oauth/device_authorization'], limiters.register);
  app.use('/v1/auth/password-reset', limiters.reset);

  app.get('/health', (req, res) => res.json({ status: 'ok', service: 'api' }));
  // Still 200 when the database is not answering (so a deploy is not held up by a blip), but it says so for monitoring.
  app.get('/v1/health', async (req, res) => {
    const database = store.ping ? await store.ping().then(() => 'ok', () => 'unreachable') : undefined;
    res.json({ status: 'ok', service: 'api', version: appVersion, api_level: apiLevel, min_client_level: minClientLevel, ...(database && { database }) });
  });

  const appOAuth = createOAuthRouters(store, { publicApiUrl, publicAppUrl });
  app.use('/.well-known', appOAuth.discovery);

  // Everything under /v1 needs a signed-in user or a credential, except signing in itself and the OAuth endpoints an app
  // uses before it has any.
  const authenticationMiddleware = createAuthenticationMiddleware(store, apiAccessToken);
  const publicPosts = new Set([
    '/auth/login', '/auth/password-reset', '/auth/password-reset/confirm',
    '/auth/passkeys/authentication/options', '/auth/passkeys/authentication/verify',
    '/oauth/register', '/oauth/token', '/oauth/revoke', '/oauth/device_authorization',
    // Webhooks from the sources, believed only when signed with a secret pm knows (see webhooks.js).
    ...webhookSources.map((source) => `/webhooks/${source}`)
  ]);
  app.use('/v1', (req, res, next) => {
    if (req.method === 'POST' && publicPosts.has(req.path)) return next();
    if (req.path === '/health') return next();
    // A picture is found by its unguessable address, so a page or a note can show it without signing in (images.js).
    if (req.method === 'GET' && /^\/images\/[0-9a-f]{32}\.[a-z]+$/.test(req.path)) return next();
    req.authenticationRequired = true;
    return authenticationMiddleware(req, res, next);
  });
  app.use('/v1', limiters.api, (req, res, next) => {
    if (!req.authenticationRequired || req.path === '/health') return next();
    // API keys and OAuth tokens are limited to their scopes: `read` covers GET, `write` everything else. The MCP endpoint itself
    // only relays JSON-RPC over POST; the API calls it makes with the same credential are checked against the scopes in turn.
    const relaysToApi = req.path === '/mcp' || req.path.startsWith('/mcp/');
    if (req.authScopes && !relaysToApi && !scopeAllowsMethod(req.authScopes, req.method)) {
      res.set('WWW-Authenticate', 'Bearer error="insufficient_scope", scope="write"');
      return res.status(403).json({ error: 'This credential only has read access', code: 'insufficient_scope' });
    }
    if (req.authSource) return next();
    // An MCP client without a token is told where to find how to sign in (RFC 9728).
    const resourceMetadata = relaysToApi ? appOAuth.resourceMetadataUrl(req) : undefined;
    res.set('WWW-Authenticate', resourceMetadata ? `Bearer resource_metadata="${resourceMetadata}"` : 'Bearer');
    return res.status(401).json({ error: 'Unauthorized' });
  });
  // What a signed-in caller reads may be kept by that caller alone and checked again on every use: Express gives each answer an
  // ETag, so an unchanged one is a 304 with no body. Anything that signs in, carries a credential or a secret stays `no-store`
  // (set above, as for every answer to someone not signed in).
  app.use('/v1', (req, res, next) => {
    if (req.authSource && ['GET', 'HEAD'].includes(req.method) && !secretPaths.test(req.path)) res.set('Cache-Control', 'private, no-cache');
    return next();
  });
  // Remote MCP endpoint (stateless Streamable HTTP): reuses the authentication and rate limiting above.
  app.use('/v1/mcp', createMcpHttpHandler({ apiUrl: mcpApiUrl, resourceMetadataUrl: appOAuth.resourceMetadataUrl, scopesOf: (req) => req.authScopes }));
  app.use('/v1/oauth', appOAuth.protocol);
  app.use('/v1/auth/oauth', appOAuth.account);
  app.use('/v1/auth', createAuthRouter(store, { otpSecretEncryptionKey, sessionCookieDomain, sendResetEmail, publicAppUrl, webAuthn, loginThrottle }));

  const v1 = express.Router();
  app.use('/v1', v1);
  v1.use(createAccessMiddleware(store));

  // Set once the routes are made (a webhook only comes after): the AI answering a reply to it in a task's comments.
  let researchReplies = null;
  const webhooks = createWebhooks({ store, settings, sync: (options) => sync(options), onEvent: (source, body) => Promise.all([notifier.webhook?.(source, body), researchReplies?.onWebhook(source, body)]), fetch, publicApiUrl, debounceMs: webhookDebounceMs });
  const requestOrigin = (req) => `${req.protocol}://${req.get('host')}`;

  v1.post('/webhooks/:source', async (req, res) => {
    const { status, body } = await webhooks.receive(req.params.source, { raw: req.rawBody, headers: req.headers, body: req.body });
    res.status(status).json(body);
  });

  // Where each source sends webhooks, whether a secret is set, and when one last came.
  v1.get('/webhooks', async (req, res) => res.json({ webhooks: await webhooks.status({ origin: requestOrigin(req) }),
    interval_minutes: Number(process.env.SYNC_INTERVAL_MINUTES ?? 10), fallback_minutes: Number(process.env.SYNC_FALLBACK_MINUTES ?? 60) }));

  // Makes (or, with `secret`, sets) the signing secret for a source and shows it once.
  v1.post('/webhooks/:source/secret', async (req, res) => {
    if (!webhookSources.includes(req.params.source)) fail(404, 'Unknown source');
    const secret = await webhooks.setSecret(req.params.source, text(req.body?.secret));
    res.json({ source: req.params.source, secret, url: webhooks.urlFor(req.params.source, requestOrigin(req)) });
  });

  // ClickUp can only be given a webhook through its API: make one for each workspace the connected accounts can see.
  v1.post('/webhooks/clickup/create', async (req, res) => {
    res.json(await webhooks.createClickupWebhooks({ credentials: await credentialsNow(), endpoint: webhooks.urlFor('clickup', requestOrigin(req)) }));
  });

  // Linear lets a workspace admin make its webhook through the API, with the secret pm chooses.
  v1.post('/webhooks/linear/create', async (req, res) => {
    res.json(await webhooks.createLinearWebhooks({ credentials: await credentialsNow(), endpoint: webhooks.urlFor('linear', requestOrigin(req)) }));
  });

  const findClient = async (ref) => (await store.getClient(ref)) || fail(404, 'Client not found');
  const findProject = async (ref) => (await store.getProject(ref)) || fail(404, 'Project not found');
  const findTask = async (id) => (await store.getTask(id)) || fail(404, 'Task not found');

  const agentHosts = createAgentHosts(store);
  const agentStatus = agentHosts.status;
  const aiOnline = async () => (await agentStatus()).ai_online;

  const webUrls = [publicAppUrl, ...String(otherWebUrls || '').split(',')].map((url) => { try { return new URL(String(url).trim()).origin; } catch { return null; } }).filter((url, index, all) => url && all.indexOf(url) === index);
  // pm's own web addresses (host and port): a link to one of them is not another site's.
  const ownHosts = webUrls.map((url) => new URL(url).host);

  v1.get('/session', async (req, res) => {
    const accounts = await store.listAccounts();
    const connected = (provider) => accounts.some((account) => account.provider === provider && !account.disabled);
    // `web_url` is where the web app is, and `web_urls` every address it is known by, so a client can tell a link to one of pm's own pages (a task in a note) from any other.
    res.json({ ok: true, web_url: publicAppUrl ? publicAppUrl.replace(/\/+$/, '') : null, web_urls: webUrls, mcp_url: publicApiUrl ? `${publicApiUrl.replace(/\/+$/, '')}/v1/mcp` : null,
      agent_app: (await store.getSetting('agent_app')) || defaultAgentApp,
      clickup_links: (await store.getSetting('clickup_links')) || defaultClickupLinks,
      linear_links: (await store.getSetting('linear_links')) || defaultLinearLinks,
      sources: {
        github: Boolean(settings.githubToken) || connected('github'),
        clickup: Boolean(settings.clickupToken) || connected('clickup'),
        linear: Boolean(settings.linearToken) || connected('linear'),
        jira: connected('jira'),
        bitbucket: connected('bitbucket')
      } });
  });

  // Which Biz (live or local) is a setting you can change, so the addresses are read when they are needed.
  const useBiz = async () => {
    const chosen = await store.getSetting('biz_environment');
    if (chosen || !oauth.biz) oauth.biz = bizEndpoints(chosen);
    return oauth.biz;
  };
  const credentialsNow = async () => { await useBiz(); return loadCredentials(store, settings, { oauth, fetch }); };
  async function accountInput(body) {
    const input = {};
    for (const provider of providers) {
      const value = body[`${provider}_account_id`] === undefined ? body[`${provider}_account`] : body[`${provider}_account_id`];
      if (value === undefined) continue;
      if (value === null || value === '') {
        input[`${provider}_account_id`] = null;
        continue;
      }
      const account = await store.findAccount(provider, value);
      if (!account) fail(400, `No connected ${providerLabels[provider]} account ${value}`);
      input[`${provider}_account_id`] = account.id;
    }
    return input;
  }
  async function prepareRepo(body, options) {
    const input = newRepoInput(body, options);
    const wanted = body.account ?? body.account_id;
    const account = wanted !== undefined && wanted !== null && wanted !== '' ? await store.findAccount('github', wanted) || fail(400, `No connected GitHub account ${wanted}`) : null;
    const candidates = (await credentialsNow()).github.filter((credential) => !account || credential.accountId === account.id);
    if (!candidates.length) fail(409, account ? `Connect GitHub account ${account.login} again (or switch it back on) under Accounts` : 'Connect a GitHub account under Accounts first: that is what makes the repository');
    return { input, candidates };
  }
  async function makeRepo({ input, candidates }) {
    const made = await readWithCredentials(candidates, async (token, credential) => ({ ...await createGithubRepo(input, { token, fetch }), accountId: credential.accountId }),
      { what: 'GitHub' }).catch((error) => fail(error.status === 422 ? (/already exists/i.test(error.message) ? 409 : 400) : 502, error.message));
    forgetDirectory('github');
    return made;
  }
  const repoLabel = (repo) => `${repo.private ? 'private' : 'public'} repository ${repo.full_name}`;
  // With the task's prompt and branch, and the T3 threads pm started for it before (so a launch can reopen one), and the app
  // a coding agent would start in (`agent_app`) and the one a research agent would run in (`research_app`): the project's choice, else the account's. Subtasks go in too: the page lists them,
  // and the prompt hands them to the agent as part of the work.
  // The branch is the task's name for one, and for a task that came back under the same id (a recurring one) the next round's (branch-round.js);
  // `branch` is the one a launch was queued with, which a rename since would have changed.
  const taskForLaunch = async (task, { branch } = {}) => {
    const subtasks = await store.listSubtasks(task);
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const agentApp = project?.agent_app || (await store.getSetting('agent_app')) || defaultAgentApp;
    const researchApp = project?.research_app || (await store.getSetting('research_app')) || defaultResearchApp;
    const runs = await store.listAgentRuns({ taskId: task.id, limit: 200 });
    const round = launchRound(task, runs);
    const threads = roundThreads(round, runs, await store.listThreads(task.id));
    const designTools = readDesignTools(await store.getSetting('design_tools'));
    return { ...task, subtasks, last_agent_type: await store.lastAgentType(task.id), design_tools: designToolSummary(designTools), ...promptFor({ ...task, subtasks }, branch || round.branch, { onGithub: task.source === 'github' || Boolean(project?.github_repos?.length) }), threads, agent_app: agentApps.includes(agentApp) ? agentApp : defaultAgentApp, research_app: researchApps.includes(researchApp) ? researchApp : defaultResearchApp };
  };
  // `focus` and `planned_for` work for every task. `status` (open, in_progress, done, dropped), `due_date`, `body` (the description,
  // as Markdown) and `project` (the project to move it to: Linear only) change it at its source.
  // The pull request a task is about: the task itself when it is one, else the open pull request that names it.
  async function pullRequestOf(task) {
    const pull = task.kind === 'pr' ? task : (await store.listLinkedPullRequests(task))[0];
    if (!pull) fail(404, 'This task has no open pull request');
    if (pull.source !== 'github') fail(409, `pm follows checks and reviews only on GitHub pull requests (this one is on ${providerLabels[pull.source] || pull.source})`);
    return pull;
  }
  async function readPullRequest(pull, use) {
    const [repo, number] = String(pull.external_id).split('#');
    const project = pull.project_id ? await store.getProject(pull.project_id) : null;
    const credentials = await credentialsNow();
    const candidates = project ? credentialsFor(project, 'github', credentials) : credentials.github;
    return readWithCredentials(candidates, (token) => use({ repo, number, token }), { what: `GitHub ${pull.external_id}` })
      .catch((error) => fail([404, 409].includes(error.status) ? error.status : 502, error.message));
  }
  async function followUpFor(task, kind) {
    if (!followUps.includes(kind)) fail(400, `kind must be one of ${followUps.join(', ')}`);
    const pull = await pullRequestOf(task);
    const details = await readPullRequest(pull, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch }));
    const ref = task.source === 'github' && task.kind === 'issue' ? `#${String(task.external_id).split('#').pop()}` : task.source === 'linear' || task.source === 'jira' ? task.external_id : null;
    return followUpPrompt(kind, details, { ref });
  }
  // Changed at the source with the account that reads the task's project (falling back to the others, as a sync does).
  const writeAtSource = async (task, write) => {
    // A task that lives in pm has no source to sign in to: the change is pm's own.
    if (task.source === 'pm') return write(null, null);
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const credentials = await credentialsNow();
    const candidates = project ? credentialsFor(project, task.source, credentials) : credentials[task.source];
    return readWithCredentials(candidates, (token, credential) => write(token, credential),
      { what: `${providerLabels[task.source]} ${task.external_id}` })
      .catch((error) => fail(error.status === 409 ? 409 : 502, error.message));
  };
  const readClickupTask = clickupArtifacts
    || ((task) => writeAtSource(task, (token) => readClickupArtifacts(task.external_id, { token, fetch, own: ownHosts })));
  settingsRoutes({ oauth, store, useBiz, v1 });
  accountsRoutes({ agentStatus, credentialsNow, fetch, findProject, makeRepo, oauth, prepareRepo, repoLabel, settings, store, sync, useBiz, v1, webhooks });
  clientsRoutes({ accountInput, credentialsNow, fetch, findClient, google, makeRepo, oauth, prepareRepo, repoLabel, store, sync, useBiz, v1 });
  projectsRoutes({ accountInput, findClient, findProject, store, sync, v1 });
  notificationsRoutes({ agentStatus, notifier, store, v1 });
  attentionRoutes({ credentialsNow, fetch, gmail, notifier, store, v1 });
  emailRoutes({ credentialsNow, fetch, findTask, gmail, oauth, store, v1 });
  imagesRoutes({ credentialsNow, fetch, images, publicApiUrl, v1 });
  linkPreviewRoutes({ linkPreviews, v1 });
  notesRoutes({ agentStatus, findClient, findProject, findTask, store, v1 });
  workflowsRoutes({ store, v1 });
  scopeRoutes({ agentStatus, credentialsNow, fetch, findClient, findProject, makeRepo, prepareRepo, repoLabel, store, sync, v1 });
  usageRoutes({ findClient, findTask, store, v1 });
  recommendationRoutes({ agentStatus, fetch, findTask, store, v1, writeAtSource });
  // Recurring tasks and timed agents; made once the routes that start an agent are.
  let scheduler = null;
  const afterFinish = async (taskId) => scheduler.advance(taskId);
  const { changeTask } = tasksRoutes({ afterFinish, afterComment: (...args) => researchReplies?.afterComment(...args), agentStatus, credentialsNow, fetch, findClient, findProject, findTask, followUpFor, demo, gmail, ownHosts, pullRequestOf, readClickupTask, readPullRequest, store, sync, taskForLaunch, v1, writeAtSource });
  clientPauseRoutes({ agentStatus, changeTask, credentialsNow, fetch, findClient, google, store, v1 });
  wrapUpRoutes({ agentStatus, changeTask, fetch, findTask, readPullRequest, store, sync, v1, writeAtSource });
  const aiReviews = createAiReviews({ store, readPullRequest, demo, fetch });
  const system = systemRoutes({ aiReviews, afterFinish, agentStatus, credentialsNow, fetch, findClient, findProject, findTask, followUpFor, google, latestRelease, oauth, pulse, store, sync, taskForLaunch, v1, writeAtSource });
  ({ researchReplies } = system);
  claimRoutes({ agentHosts, pulse, store, taskForLaunch, v1 });
  // The server runs its `tick` on a timer (jobs/schedule-worker.js).
  scheduler = createScheduler({ store, startAgent: system.startScheduledAgent, retryMerges: system.retryMerges, agentOnline: async (type) => (type === 'coding' ? (await agentStatus()).online : aiOnline()), sqlTime });
  app.scheduler = scheduler;
  // The Tonight queue runs on the same timer (overnight.js).
  const recurring = scheduler.tick;
  scheduler.tick = async () => { await recurring(); await system.overnight.tick(); };

  // Plans the next day or week on the schedules people set (planning/auto.js); the server runs its `tick` on a timer.
  app.autoPlanner = createAutoPlanner({
    store,
    buildDeps: async (userId) => ({ locale: 'en-US', userId, store, credentials: await credentialsNow(), fetch, google, agentOnline: aiOnline })
  });

  app.use((req, res) => res.status(404).json({ error: 'Route not found', path: req.path }));

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    if (error instanceof HttpError || error.status) return res.status(error.status).json({ error: error.message, ...(error.note !== undefined && { note: error.note }) });
    // The database (or the network to it) is down: that is the server being unavailable, which a client may try again, not a bug.
    if (isDatabaseUnavailable(error)) {
      console.error(`${req.method} ${req.originalUrl.split('?')[0]}: database unavailable (${error.code})`);
      return res.status(503).set('Retry-After', '5').json({ error: 'pm is starting up or its database is unavailable. Try again in a moment.' });
    }
    console.error(`${req.method} ${req.originalUrl.split('?')[0]}:`, error);
    return res.status(500).json({ error: 'Something went wrong' });
  });

  return app;
}
