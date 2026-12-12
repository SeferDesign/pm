import express from 'express';
import helmet from 'helmet';
import { MySqlStore, agentApps, defaultAgentApp, launchActions, projectStatuses, sqlTime } from './db/store.js';
import { runSync, sourceNames, syncSettings, taskSourceNames } from './sync.js';
import { changesData, changesSearch, pulse as sharedPulse } from './pulse.js';
import { createSearchIndex } from './search-index.js';
import { markdownFiles, findUnlinked, listNotesFiles, notesKind, slugify } from './sources/markdown.js';
import { normalizeRepo } from './sources/github.js';
import { normalizeClickupTarget } from './sources/clickup.js';
import { linearColor, normalizeLinearTarget } from './sources/linear.js';
import { jiraCredential, jiraRequest, normalizeJiraTarget, normalizeSite } from './sources/jira.js';
import { promptFor } from './launch.js';
import { clientSummary } from './summary.js';
import { planningRoutes } from './planning/routes.js';
import { syncCalendars } from './planning/service.js';
import { completeGoogleSignIn, defaultGoogleRedirect, googleAuthorizeUrl, googleRedirect } from './google.js';
import { bizAuthorizeUrl, bizEndpoints, bizRedirect, bizEnvironments, completeBizSignIn, createPkce, ensureBizClient, listBizClients } from './biz.js';
import { bodyWriters, deleters, dueWriters, linearTargetOf, moveWriters, stateForStatus, taskStatuses, writers } from './writes.js';
import { assigneesFor, createTask, destinationsFor, dueDateInput, scopeFor } from './create.js';
import { createInLinear, createProjectInLinear, managements, onboardingKinds } from './onboarding.js';
import { createGithubRepo, validOwner, validRepoName } from './github-repos.js';
import { forgetDirectory, listClickupLocations, listClickupWorkspaces, listGithubOwners, listGithubRepos, listJiraLocations, listLinearInitiatives, listLinearLocations, listLinearProjects } from './directory.js';
import { replaceNotes } from './notes-ingest.js';
import { callSummaryRequest, cleanPmNotePath, contentHash, fileNameFor, freePath, isConflictCopy, macSync, meetingNote, noteLimits, noteOutline, noteTasksRequest, pathFor, placeNote, presentNote, readCallSummary, readNoteTasks, readSpeakerNames, readSyncReport, speakerLabels, speakerNamesRequest, taskKey, transcriptLimit } from './pm-notes.js';
import { loadPlanning } from './planning/settings.js';
import { followUpPrompt, followUps, pullRequestDetails, rerunFailedChecks } from './pulls.js';
import { createWebhooks, webhookSources } from './webhooks.js';
import { createAuthRouter } from './routing/auth.js';
import { createAuthenticationMiddleware } from './routing/authentication.js';
import { createOAuthRouters, oauthPublicCors, scopeAllowsMethod } from './routing/oauth/routes.js';
import { createOriginProtection, createRateLimiters } from './routing/security.js';
import { createMcpHttpHandler } from '@seferpm/mcp/src/http.js';
import { appVersion } from './version.js';
import { isDatabaseUnavailable } from './db/pool.js';
import { taskForLink } from './task-links.js';
import { authorizeUrl, checkAccount, completeSignIn, createState, credentialsFor, encryptToken, loadCredentials, oauthReady, oauthSettings, providerLabels, providers, readState, readWithCredentials, redirectUri, tokenProviders } from './accounts.js';

// Apps that can open a notes file from a link. Obsidian finds the vault that holds the file on its own.
export const notesApps = ['obsidian', 'zed', 'vscode', 'cursor'];
const defaultNotesApp = 'obsidian';
// Where ClickUp and Linear task links open: the desktop app (clickup:// or linear://) or the browser.
export const clickupLinkTargets = ['app', 'web'];
const defaultClickupLinks = 'app';
const defaultLinearLinks = 'app';
const colorPattern = /^#[0-9a-f]{6}$/i;
// The agent checks in every few seconds while it waits; a minute of silence means it is not running.
const agentOnlineSeconds = 60;

/** A pick as the web app sees it: the chosen path once there is one. */
const presentPick = (launch) => ({ id: launch.id, status: launch.status, path: launch.status === 'done' ? launch.result_url : null, message: launch.message || null });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => { throw new HttpError(status, message); };
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);
// Express 5 passes rejected promises to the error handler, so handlers can simply throw.
const route = (handler) => handler;

function clientInput(body, { creating }) {
  const input = {};
  if (body.name !== undefined) input.name = text(body.name) || fail(400, 'A client needs a name');
  if (body.slug !== undefined || creating) input.slug = slugify(body.slug || body.name) || fail(400, 'A client needs a name');
  if (body.color !== undefined) input.color = body.color ? (colorPattern.test(body.color) ? body.color : fail(400, 'Color must look like #3a7bd5')) : null;
  if (body.notes_folder !== undefined) input.notes_folder = notesPathInput(body.notes_folder);
  if (body.instructions !== undefined) input.instructions = text(body.instructions);
  if (body.archived !== undefined) input.archived = Boolean(body.archived);
  if (body.linear_initiative !== undefined) input.linear_initiative = tieInput(body.linear_initiative, 'linear_initiative');
  if (body.clickup_workspace !== undefined) input.clickup_workspace = tieInput(body.clickup_workspace, 'clickup_workspace');
  if (body.biz_client_id !== undefined) input.biz_client_id = text(String(body.biz_client_id ?? ''));
  if (body.auto_pr !== undefined) input.auto_pr = body.auto_pr === true || body.auto_pr === 'true';
  if (creating && !input.name) fail(400, 'A client needs a name');
  return input;
}

/** What a client is tied to at a source (a Linear initiative, a ClickUp workspace): { id, name, url } as the picker gives it (a Linear initiative also its color), or empty to untie. */
function tieInput(value, field) {
  if (value === null || value === '') return null;
  const id = value && typeof value === 'object' ? text(String(value.id ?? '')) : null;
  if (!id) fail(400, `${field} needs an id (pick one from your connected accounts)`);
  const color = field === 'linear_initiative' ? linearColor(value.color) : null;
  return { id, name: text(value.name) || null, url: text(value.url) || null, ...(color && { color }) };
}

/** A notes document or folder, relative to the notes folder, with no way out of it. */
function notesPathInput(value) {
  const clean = text(value)?.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!clean) return null;
  if (clean.split('/').includes('..')) fail(400, 'A notes path has to stay inside the notes folder');
  return clean;
}

function targetsInput(value, normalize, label, expected) {
  const values = (Array.isArray(value) ? value : [value]).filter((item) => item !== null && item !== '');
  const targets = [];
  for (const item of values) {
    const target = normalize(item) || fail(400, `${label} "${typeof item === 'object' ? JSON.stringify(item) : item}" is not ${expected}`);
    if (!targets.some((known) => known.kind === target.kind && known.id === target.id)) targets.push(target);
  }
  return targets;
}

/** A list of folders: trimmed, without blanks or repeats. */
function reposInput(values) {
  if (!Array.isArray(values)) fail(400, 'repos must be a list of folders');
  const repos = [];
  for (const value of values) {
    const path = text(value);
    if (path && !repos.includes(path)) repos.push(path);
  }
  if (repos.length > 20) fail(400, 'A project can have at most 20 folders');
  return repos;
}

/**
 * A repository to make, from a request: a name (the project's, when the caller has one and none is given), who owns it (a login:
 * an organization, or the account's own when empty), a description, and private unless `private` is false.
 */
function newRepoInput(body, { fallbackName = null } = {}) {
  const name = text(body.name) || fallbackName || fail(400, 'A repository needs a name');
  if (!validRepoName(name)) fail(400, 'A repository name can use letters, numbers, dots, hyphens and underscores');
  const owner = text(body.owner);
  if (owner && !validOwner(owner)) fail(400, 'The owner must be a GitHub user or organization name');
  if (body.private !== undefined && typeof body.private !== 'boolean') fail(400, 'private must be true or false');
  return { name, owner, description: text(body.description), isPrivate: body.private ?? true };
}

function projectInput(body, { creating }) {
  const input = {};
  if (body.name !== undefined) input.name = text(body.name) || fail(400, 'A project needs a name');
  if (body.slug !== undefined || creating) input.slug = slugify(body.slug || body.name) || fail(400, 'A project needs a name');
  if (body.status !== undefined) input.status = projectStatuses.includes(body.status) ? body.status : fail(400, `Status must be one of ${projectStatuses.join(', ')}`);
  for (const field of ['description', 'base_branch', 'instructions', 'agent_provider', 'agent_model']) {
    if (body[field] !== undefined) input[field] = text(body[field]);
  }
  // The app this project's agents start in; empty follows the account's choice in Settings.
  if (body.agent_app !== undefined) {
    input.agent_app = text(body.agent_app);
    if (input.agent_app && !agentApps.includes(input.agent_app)) fail(400, `agent_app must be one of ${agentApps.join(', ')}, or empty`);
  }
  // The project's folders on the Mac. `repos` replaces the whole list; `repo_path` (one folder, or "" for none) is the
  // short way to set a project that has just one.
  if (body.repos !== undefined) input.repos = reposInput(body.repos);
  else if (body.repo_path !== undefined) input.repos = reposInput(text(body.repo_path) ? [body.repo_path] : []);
  if (body.notes_file !== undefined) input.notes_file = notesPathInput(body.notes_file);
  // Open a pull request when the work is done: true, false, or null / "client" to follow the client (the default).
  if (body.auto_pr !== undefined) {
    input.auto_pr = body.auto_pr === null || body.auto_pr === '' || body.auto_pr === 'client' ? null : body.auto_pr === true || body.auto_pr === 'true';
  }
  // On (the default): only GitHub, ClickUp and Linear issues assigned to the account that reads the project.
  if (body.assigned_only !== undefined) input.assigned_only = body.assigned_only === true || body.assigned_only === 'true';
  // GitHub repositories: `github_repos` replaces the whole list; `github_repo` (one, or "" for none) is the short way.
  if (body.github_repos !== undefined || body.github_repo !== undefined) {
    const given = body.github_repos !== undefined ? body.github_repos : text(body.github_repo) ? [body.github_repo] : [];
    if (!Array.isArray(given)) fail(400, 'github_repos must be a list of owner/name');
    input.github_repos = [];
    for (const value of given.filter((item) => text(item))) {
      const repo = normalizeRepo(value) || fail(400, 'GitHub repository must look like owner/name');
      if (!input.github_repos.some((known) => known.toLowerCase() === repo.toLowerCase())) input.github_repos.push(repo);
    }
    if (input.github_repos.length > 20) fail(400, 'A project can follow at most 20 GitHub repositories');
  }
  // Each replaces the whole set. ClickUp: lists, folders and spaces (ids, "space:123", or URLs). Linear: teams and
  // projects ("team:ENG", a team key, "project:<id>", or URLs).
  if (body.clickup_targets !== undefined) input.clickup_targets = targetsInput(body.clickup_targets, normalizeClickupTarget, 'ClickUp', 'a list, folder or space id or URL');
  if (body.linear_targets !== undefined) input.linear_targets = targetsInput(body.linear_targets, normalizeLinearTarget, 'Linear', 'a team key, team or project URL, or project:<id>');
  // Jira projects, by key ("WEB") or a link to the project or one of its issues.
  if (body.jira_targets !== undefined) input.jira_targets = targetsInput(body.jira_targets, normalizeJiraTarget, 'Jira', 'a project key such as WEB, or a link to the project or one of its issues');
  if (creating && !input.name) fail(400, 'A project needs a name');
  return input;
}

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
  webhookDebounceMs = 2000,
  // Where the MCP endpoint makes its API calls: this same server, with the caller's own credential.
  mcpApiUrl = `http://127.0.0.1:${process.env.PORT || 3000}/v1`,
  settings = syncSettings(),
  // What tells clients something changed, and whether one is open (see pulse.js); the timed sync shares it.
  pulse = sharedPulse,
  sync: runSource = (options) => runSync(store, { settings, ...options }),
  oauth = oauthSettings(),
  fetch = globalThis.fetch,
  google = undefined,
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
    res.on('finish', () => { if (changesData(req.method, req.path, res.statusCode)) pulse.bump({ search: changesSearch(req.path) }); });
    return next();
  });
  // The notes snapshot the Mac agent sends can be large; everything else is small.
  // A webhook is signed over its exact bytes, so the raw body is kept for those.
  const smallJson = express.json({ limit: '1mb', verify: (req, _res, buf) => { if (req.path.startsWith('/v1/webhooks/')) req.rawBody = buf; } });
  const notesJson = express.json({ limit: '25mb' });
  app.use((req, res, next) => (req.path === '/v1/notes/snapshot' ? notesJson : smallJson)(req, res, next));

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
  app.use('/v1/auth', limiters.auth);
  app.use(['/v1/oauth/register', '/v1/oauth/device_authorization'], limiters.register);
  app.use('/v1/auth/password-reset', limiters.reset);

  app.get('/health', (req, res) => res.json({ status: 'ok', service: 'api' }));
  // Still 200 when the database is not answering (so a deploy is not held up by a blip), but it says so for monitoring.
  app.get('/v1/health', async (req, res) => {
    const database = store.ping ? await store.ping().then(() => 'ok', () => 'unreachable') : undefined;
    res.json({ status: 'ok', service: 'api', version: appVersion, ...(database && { database }) });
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
  // Remote MCP endpoint (stateless Streamable HTTP): reuses the authentication and rate limiting above.
  app.use('/v1/mcp', createMcpHttpHandler({ apiUrl: mcpApiUrl, resourceMetadataUrl: appOAuth.resourceMetadataUrl, scopesOf: (req) => req.authScopes }));
  app.use('/v1/oauth', appOAuth.protocol);
  app.use('/v1/auth/oauth', appOAuth.account);
  app.use('/v1/auth', createAuthRouter(store, { otpSecretEncryptionKey, sessionCookieDomain, sendResetEmail, publicAppUrl, webAuthn }));

  const v1 = express.Router();
  app.use('/v1', v1);

  const webhooks = createWebhooks({ store, settings, sync: (options) => sync(options), fetch, publicApiUrl, debounceMs: webhookDebounceMs });
  const requestOrigin = (req) => `${req.protocol}://${req.get('host')}`;

  v1.post('/webhooks/:source', route(async (req, res) => {
    const { status, body } = await webhooks.receive(req.params.source, { raw: req.rawBody, headers: req.headers, body: req.body });
    res.status(status).json(body);
  }));

  // Where each source sends webhooks, whether a secret is set, and when one last came.
  v1.get('/webhooks', route(async (req, res) => res.json({ webhooks: await webhooks.status({ origin: requestOrigin(req) }),
    interval_minutes: Number(process.env.SYNC_INTERVAL_MINUTES ?? 10), fallback_minutes: Number(process.env.SYNC_FALLBACK_MINUTES ?? 60) })));

  // Makes (or, with `secret`, sets) the signing secret for a source and shows it once.
  v1.post('/webhooks/:source/secret', route(async (req, res) => {
    if (!webhookSources.includes(req.params.source)) fail(404, 'Unknown source');
    const secret = await webhooks.setSecret(req.params.source, text(req.body?.secret));
    res.json({ source: req.params.source, secret, url: webhooks.urlFor(req.params.source, requestOrigin(req)) });
  }));

  // ClickUp can only be given a webhook through its API: make one for each workspace the connected accounts can see.
  v1.post('/webhooks/clickup/create', route(async (req, res) => {
    res.json(await webhooks.createClickupWebhooks({ credentials: await credentialsNow(), endpoint: webhooks.urlFor('clickup', requestOrigin(req)) }));
  }));

  // Linear lets a workspace admin make its webhook through the API, with the secret pm chooses.
  v1.post('/webhooks/linear/create', route(async (req, res) => {
    res.json(await webhooks.createLinearWebhooks({ credentials: await credentialsNow(), endpoint: webhooks.urlFor('linear', requestOrigin(req)) }));
  }));

  const findClient = async (ref) => (await store.getClient(ref)) || fail(404, 'Client not found');
  const findProject = async (ref) => (await store.getProject(ref)) || fail(404, 'Project not found');
  const findTask = async (id) => (await store.getTask(id)) || fail(404, 'Task not found');

  async function agentStatus() {
    const seenAt = await store.getSetting('agent_seen_at');
    const seconds = seenAt ? (Date.now() - Date.parse(seenAt)) / 1000 : null;
    return { seen_at: seenAt, online: seconds !== null && seconds < agentOnlineSeconds, host: await store.getSetting('agent_host') };
  }

  v1.get('/session', route(async (req, res) => {
    const accounts = await store.listAccounts();
    const connected = (provider) => accounts.some((account) => account.provider === provider && !account.disabled);
    // Where the notes live on your Mac, for links that open a file: the folder mounted into the local stack, else the one
    // `pm agent` last pushed from.
    const notesHost = process.env.NOTES_DIR_HOST || (settings.notesFromAgent ? await store.getSetting('notes_root_host') : null) || (settings.notesFromAgent ? null : settings.notesRoot);
    // `web_url` is where the web app is, and `web_urls` every address it is known by, so a client can tell a link to one of pm's own pages (a task in a note) from any other.
    const webUrls = [publicAppUrl, ...String(otherWebUrls || '').split(',')].map((url) => { try { return new URL(String(url).trim()).origin; } catch { return null; } }).filter((url, index, all) => url && all.indexOf(url) === index);
    res.json({ ok: true, web_url: publicAppUrl ? publicAppUrl.replace(/\/+$/, '') : null, web_urls: webUrls, mcp_url: publicApiUrl ? `${publicApiUrl.replace(/\/+$/, '')}/v1/mcp` : null, notes_root: settings.notesRoot ? notesHost : null, notes_from_agent: Boolean(settings.notesFromAgent),
      notes_app: (await store.getSetting('notes_app')) || defaultNotesApp,
      agent_app: (await store.getSetting('agent_app')) || defaultAgentApp,
      clickup_links: (await store.getSetting('clickup_links')) || defaultClickupLinks,
      linear_links: (await store.getSetting('linear_links')) || defaultLinearLinks,
      sources: {
        markdown: Boolean(settings.notesRoot),
        github: Boolean(settings.githubToken) || connected('github'),
        clickup: Boolean(settings.clickupToken) || connected('clickup'),
        linear: Boolean(settings.linearToken) || connected('linear'),
        jira: connected('jira')
      } });
  }));

  // -------------------------------------------------------------------------------------------------------- settings

  const readSettings = async () => ({
    notes_app: (await store.getSetting('notes_app')) || defaultNotesApp,
    notes_apps: notesApps,
    agent_app: (await store.getSetting('agent_app')) || defaultAgentApp,
    agent_apps: agentApps,
    biz_environment: (await useBiz()).environment,
    biz_environments: oauth.biz.environment === 'custom' ? ['custom'] : Object.keys(bizEnvironments()),
    clickup_links: (await store.getSetting('clickup_links')) || defaultClickupLinks,
    clickup_link_targets: clickupLinkTargets,
    linear_links: (await store.getSetting('linear_links')) || defaultLinearLinks
  });

  v1.get('/settings', route(async (req, res) => res.json(await readSettings())));

  v1.patch('/settings', route(async (req, res) => {
    if (req.body?.notes_app !== undefined) {
      if (!notesApps.includes(req.body.notes_app)) fail(400, `notes_app must be one of ${notesApps.join(', ')}`);
      await store.setSetting('notes_app', req.body.notes_app);
    }
    if (req.body?.agent_app !== undefined) {
      if (!agentApps.includes(req.body.agent_app)) fail(400, `agent_app must be one of ${agentApps.join(', ')}`);
      await store.setSetting('agent_app', req.body.agent_app);
    }
    // Which Biz to connect to. Accounts and ties made against the other one mean nothing here, so switching asks first
    // (`force`) and clears them.
    if (req.body?.biz_environment !== undefined) {
      if (!Object.hasOwn(bizEnvironments(), req.body.biz_environment)) fail(400, `biz_environment must be one of ${Object.keys(bizEnvironments()).join(', ')}`);
      if ((await useBiz()).environment === 'custom') fail(409, 'BIZ_WEB_URL and BIZ_INTERNAL_URL are set in .env, so that Biz is used. Remove them to choose here');
      const current = oauth.biz.environment;
      if (req.body.biz_environment !== current) {
        const connected = await store.listAccounts({ provider: 'biz' });
        const tied = (await store.listClients({ includeArchived: true })).filter((client) => client.biz_client_id).length;
        if ((connected.length || tied) && req.body.force !== true) {
          fail(409, `Switching to ${req.body.biz_environment} Biz disconnects your Biz account${tied ? ` and unties ${tied} ${tied === 1 ? 'client' : 'clients'}` : ''}, since ids differ between them. Confirm to go ahead`);
        }
        for (const account of connected) await store.deleteAccount(account.id);
        await store.clearBizTies();
        await store.setSetting('biz_oauth_client', '');
      }
      await store.setSetting('biz_environment', req.body.biz_environment);
    }
    for (const name of ['clickup_links', 'linear_links']) {
      if (req.body?.[name] === undefined) continue;
      if (!clickupLinkTargets.includes(req.body[name])) fail(400, `${name} must be one of ${clickupLinkTargets.join(', ')}`);
      await store.setSetting(name, req.body[name]);
    }
    res.json(await readSettings());
  }));

  // -------------------------------------------------------------------------------------------------------- accounts

  const findProvider = (name) => (providers.includes(name) ? name : fail(404, `Accounts are for ${providers.join(', ')}`));
  const environmentTokens = { github: settings.githubToken, clickup: settings.clickupToken, linear: settings.linearToken, jira: null, google: null, biz: null };
  // Which Biz (live or local) is a setting you can change, so the addresses are read when they are needed.
  const useBiz = async () => {
    const chosen = await store.getSetting('biz_environment');
    if (chosen || !oauth.biz) oauth.biz = bizEndpoints(chosen);
    return oauth.biz;
  };
  const credentialsNow = async () => { await useBiz(); return loadCredentials(store, settings, { oauth, fetch }); };

  v1.get('/accounts', route(async (req, res) => {
    await useBiz();
    const status = (provider) => ({
      ...(provider === 'biz' && { environment: oauth.biz.environment, environments: oauth.biz.environment === 'custom' ? ['custom'] : Object.keys(bizEnvironments()), web_url: oauth.biz.webUrl }),
      oauth: oauthReady(oauth, provider),
      // Jira connects with a site, an email and an API token pasted in, not a sign-in page.
      ...(tokenProviders.includes(provider) && { token_connect: true }),
      redirect_uri: provider === 'google' ? (oauth.google?.redirectUri || defaultGoogleRedirect) : redirectUri(oauth, provider),
      environment_token: Boolean(environmentTokens[provider])
    });
    res.json({ accounts: await store.listAccounts(), providers: Object.fromEntries(providers.map((provider) => [provider, status(provider)])) });
  }));

  // Starts a sign-in: returns the provider's page to send the browser to.
  v1.post('/accounts/:provider/authorize', route(async (req, res) => {
    const provider = findProvider(req.params.provider);
    if (tokenProviders.includes(provider)) fail(400, `${providerLabels[provider]} connects with an API token: send site, email and token to /accounts/${provider}/token`);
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
  }));

  // Finishes a sign-in with the code the provider sent back to the web app.
  // Jira: connects a site with an email and an API token (made at id.atlassian.com/manage-profile/security/api-tokens).
  v1.post('/accounts/jira/token', route(async (req, res) => {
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
  }));

  v1.post('/accounts/:provider/callback', route(async (req, res) => {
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
  }));

  // What the connected accounts (and fallback tokens) can see, for the project form's pickers.
  v1.get('/accounts/github/repos', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listGithubRepos(credentials.github, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // Where the connected GitHub accounts can make a repository: each one's own account, then its organizations.
  v1.get('/accounts/github/owners', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listGithubOwners(credentials.github, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // Makes a GitHub repository: { name, owner?, private?, description?, account?, project? }. Empty, and private unless `private` is
  // false. `owner` is an organization (or the account's own login; left out, the account's own). `account` (an id or login) says
  // which connected GitHub account makes it; otherwise each is tried. `project` (an id or slug) also makes that project follow it.
  v1.post('/github/repos', route(async (req, res) => {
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
  }));

  v1.get('/accounts/clickup/locations', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listClickupLocations(credentials.clickup, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // The ClickUp workspaces a client can be tied to.
  v1.get('/accounts/clickup/workspaces', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listClickupWorkspaces(credentials.clickup, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  v1.get('/accounts/linear/locations', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listLinearLocations(credentials.linear, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // The Jira projects the connected accounts can see.
  v1.get('/accounts/jira/locations', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listJiraLocations(credentials.jira, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // The Linear initiatives a client can be tied to, each with the short ids of its projects (so a project picker can put those first).
  v1.get('/accounts/linear/initiatives', route(async (req, res) => {
    const credentials = await credentialsNow();
    res.json(await listLinearInitiatives(credentials.linear, { fetch, refresh: req.query.refresh === 'true' }));
  }));

  // Which Linear projects and initiatives pm is tied to: every project and initiative the connected Linear accounts can
  // see, with the pm projects that follow each project (or its team), the pm client tied to each initiative, and, for a
  // project not followed yet, the client its initiative is tied to (so a new pm project can start with it).
  v1.get('/linear/overview', route(async (req, res) => {
    const credentials = await credentialsNow();
    const refresh = req.query.refresh === 'true';
    if (!credentials.linear.length) return res.json({ connected: false, projects: [], initiatives: [], problems: [] });
    const [found, foundInitiatives, ours, clients] = await Promise.all([
      listLinearProjects(credentials.linear, { fetch, refresh }),
      listLinearInitiatives(credentials.linear, { fetch, refresh }),
      store.listProjects({ status: 'all' }),
      store.listClients({ includeArchived: true })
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
    res.json({ connected: true, projects, initiatives, problems: [...found.problems, ...foundInitiatives.problems] });
  }));

  v1.delete('/accounts/:id', route(async (req, res) => {
    const account = (await store.getAccount(req.params.id)) || fail(404, 'Account not found');
    await store.deleteAccount(account.id);
    sync({ sources: [account.provider] }).catch(() => {});
    res.status(204).end();
  }));

  /** Tests the account's token with its provider and remembers whether it works. */
  async function testAccount(account) {
    if (!oauth.tokenKey) fail(409, 'Set TOKEN_ENCRYPTION_KEY first: account tokens are kept encrypted');
    await useBiz();
    return checkAccount(store, account.id, { tokenKey: oauth.tokenKey, oauth, fetch });
  }
  const foundAccount = async (id) => (await store.getAccount(id)) || fail(404, 'Account not found');

  // Is the connection still good? Asks the provider, and shows the answer under Accounts.
  v1.post('/accounts/:id/check', route(async (req, res) => {
    const account = await foundAccount(req.params.id);
    const result = await testAccount(account);
    res.json({ account: await store.getAccount(account.id), ...result });
  }));

  // Switches an account off: pm keeps it but stops reading and writing with it, until it is enabled again.
  v1.post('/accounts/:id/disable', route(async (req, res) => {
    const account = await foundAccount(req.params.id);
    await store.setAccountDisabled(account.id, true);
    sync({ sources: [account.provider] }).catch(() => {});
    res.json({ account: await store.getAccount(account.id) });
  }));

  // Switches it back on, but only if it still works. When it does not, it stays off and says so (`working: false`): the client
  // goes on to the reconnect flow (the provider's sign-in, or a new API token for Jira).
  v1.post('/accounts/:id/enable', route(async (req, res) => {
    const account = await foundAccount(req.params.id);
    const result = await testAccount(account);
    if (result.status === 'unreachable') fail(502, result.message);
    const working = result.status === 'ok';
    if (working) {
      await store.setAccountDisabled(account.id, false);
      sync({ sources: [account.provider] }).catch(() => {});
    }
    res.json({ account: await store.getAccount(account.id), working, ...result });
  }));

  /** Turns `github_account` / `clickup_account` (an id or login, or empty for "any account") into account ids. */
  async function accountInput(body) {
    const input = {};
    for (const provider of providers) {
      const value = body[`${provider}_account_id`] ?? body[`${provider}_account`];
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

  // Who is signed in, for clients that need the person's name (the Mac app labels your side of a recorded call with it). The shared
  // access token belongs to no one, so it gets no user.
  v1.get('/me', route(async (req, res) => {
    const user = req.authUserId ? await store.getUserProfile(req.authUserId) : null;
    if (!user) return res.json({ user: null });
    const name = [user.first_name, user.last_name].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
    res.json({ user: { id: user.id, email: user.email, first_name: user.first_name || '', last_name: user.last_name || '', name } });
  }));

  v1.get('/overview', route(async (req, res) => {
    const seenAt = await store.getSetting('changes_seen_at');
    const [counts, projects, focus, active, sync, agent, unseen, agents] = await Promise.all([
      store.taskCounts(),
      store.listProjects({ status: 'active' }),
      store.listTasks({ focus: true, limit: 50 }),
      store.listTasks({ state: 'active', limit: 50 }),
      store.listSyncRuns(),
      agentStatus(),
      store.countEvents({ since: seenAt }),
      store.listTasks({ agents: true, limit: 50 })
    ]);
    res.json({ counts, projects, focus, active, sync, agent, agents, changes: { unseen } });
  }));

  // --------------------------------------------------------------------------------------------------------- clients

  v1.get('/clients', route(async (req, res) => res.json(await store.listClients({ includeArchived: req.query.archived === 'true' }))));

  /** A Linear initiative picked without its color (the CLI, the Mac and iPhone apps) gets Linear's, so the client can follow it. Best effort. */
  async function withInitiativeColor(input) {
    const tie = input.linear_initiative;
    if (!tie || tie.color) return input;
    const credentials = await credentialsNow().catch(() => null);
    const { initiatives } = credentials?.linear.length ? await listLinearInitiatives(credentials.linear, { fetch }).catch(() => ({ initiatives: [] })) : { initiatives: [] };
    const color = initiatives.find((initiative) => initiative.id === tie.id)?.color;
    return color ? { ...input, linear_initiative: { ...tie, color } } : input;
  }

  v1.post('/clients', route(async (req, res) => {
    const input = await withInitiativeColor(clientInput(req.body || {}, { creating: true }));
    if (await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
    res.status(201).json(await store.createClient(input));
  }));

  v1.get('/clients/:ref', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    // `?brief=true`: the client alone, without its projects and tasks (what a chip in a note shows).
    if (req.query.brief === 'true') return res.json(client);
    const [projects, tasks] = await Promise.all([
      store.listProjects({ clientId: client.id, status: 'all' }),
      store.listTasks({ clientId: client.id, projectId: 'none' })
    ]);
    res.json({ ...client, projects, tasks });
  }));

  v1.patch('/clients/:ref', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    const input = await withInitiativeColor(clientInput(req.body || {}, { creating: false }));
    if (input.slug && input.slug !== client.slug && await store.getClient(input.slug)) fail(409, `A client called ${input.slug} already exists`);
    if (input.biz_client_id) {
      const other = await store.getClientByBizId(input.biz_client_id);
      if (other && other.id !== client.id) fail(409, `That Biz client is already tied to ${other.name}`);
    }
    res.json(await store.updateClient(client.id, input));
  }));

  /** Picks the connected Linear accounts to try, all of them or the one asked for (`linear_account`). */
  async function linearCandidates(body, only = null) {
    const wanted = body.linear_account ?? body.linear_account_id;
    const account = wanted !== undefined && wanted !== null && wanted !== '' ? await store.findAccount('linear', wanted) || fail(400, `No connected Linear account ${wanted}`) : null;
    const candidates = (await credentialsNow()).linear.filter((credential) => (!account || credential.accountId === account.id) && (only === null || credential.accountId === only));
    return { account, candidates };
  }

  /**
   * Checks a request to make a GitHub repository, before anything is made: the name, and that an account is connected to make it
   * with (`account`, an id or login, picks one; otherwise each connected account is tried). Returns what makeRepo needs.
   */
  async function prepareRepo(body, options) {
    const input = newRepoInput(body, options);
    const wanted = body.account ?? body.account_id;
    const account = wanted !== undefined && wanted !== null && wanted !== '' ? await store.findAccount('github', wanted) || fail(400, `No connected GitHub account ${wanted}`) : null;
    const candidates = (await credentialsNow()).github.filter((credential) => !account || credential.accountId === account.id);
    if (!candidates.length) fail(409, account ? `Connect GitHub account ${account.login} again (or switch it back on) under Accounts` : 'Connect a GitHub account under Accounts first: that is what makes the repository');
    return { input, candidates };
  }

  /** Makes the repository `prepareRepo` checked. Returns { full_name, url, private, ..., accountId }. */
  async function makeRepo({ input, candidates }) {
    const made = await readWithCredentials(candidates, async (token, credential) => ({ ...await createGithubRepo(input, { token, fetch }), accountId: credential.accountId }),
      { what: 'GitHub' }).catch((error) => fail(error.status === 422 ? (/already exists/i.test(error.message) ? 409 : 400) : 502, error.message));
    forgetDirectory('github');
    return made;
  }

  const repoLabel = (repo) => `${repo.private ? 'private' : 'public'} repository ${repo.full_name}`;

  async function onboardProject(body, res) {
    const client = await findClient(body.client ?? body.client_id ?? fail(400, 'Choose the client the project is for'));
    const initiative = client.linear_initiative?.id ? client.linear_initiative : fail(409, `${client.name} is not tied to a Linear initiative. Tie it on the client's page, or onboard the project as part of a client`);
    const projectName = text(body.project_name ?? body.name) || fail(400, 'A project needs a name');
    const projectFields = projectInput({ name: projectName }, { creating: true });
    if (await store.findProject(client.id, projectFields.slug)) fail(409, `${client.name} already has a project called ${projectFields.slug}`);
    const teamKey = text(body.linear_team) || fail(400, 'Choose the Linear team the project belongs to');
    const repoPlan = body.new_github_repo ? await prepareRepo(body.new_github_repo, { fallbackName: projectFields.slug }) : null;
    // The initiative lives in one account: make the project there, not in another one the team key might also fit.
    const credentials = await credentialsNow();
    if (!credentials.linear.length) fail(409, 'Connect a Linear account under Accounts first: the project is made in Linear');
    const known = (await listLinearInitiatives(credentials.linear, { fetch }).catch(() => ({ initiatives: [] }))).initiatives.find((item) => item.id === initiative.id);
    const { candidates } = await linearCandidates(body, known?.account_id ?? null);
    if (!candidates.length) fail(409, known ? `Connect the Linear account that has ${initiative.name || 'the initiative'} again under Accounts` : `Linear does not show the initiative ${initiative.name || initiative.id}: has it been deleted, or is its account disconnected?`);
    const linear = await readWithCredentials(candidates, async (token, credential) => ({ ...await createProjectInLinear({ initiativeId: initiative.id, projectName, teamKey }, { token, fetch }), accountId: credential.accountId }),
      { what: 'Linear' }).catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    const linearMade = `the Linear project ${linear.project.url || linear.project.name} was made`;
    const repo = repoPlan ? await makeRepo(repoPlan).catch((error) => fail(error.status, `${error.message} (${linearMade}; run this again to use it)`)) : null;
    let project;
    try {
      project = await store.createProject({
        ...projectFields, client_id: client.id,
        linear_targets: [{ kind: 'project', id: linear.project.slugId, name: linear.project.name, url: linear.project.url }], linear_account_id: linear.accountId,
        ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
      });
    } catch (error) {
      fail(500, `${error.message} (${linearMade}${repo ? ` and so was ${repo.url}` : ''}; run this again to use ${repo ? 'the project, and add the repository in its settings' : 'it'})`);
    }
    await sync({ sources: repo ? ['linear', 'github'] : ['linear'] }).catch(() => {});
    res.status(201).json({
      client, project, linear: { initiative: linear.initiative, project: linear.project, reused: linear.reused }, github: repo && { repo },
      message: `Added ${project.name} to ${client.name}; at Linear ${linear.reused.includes('project') ? 'found' : 'made'} project ${linear.project.name} in ${linear.initiative.name}${repo ? `; at GitHub made ${repoLabel(repo)}` : ''}`
    });
  }

  // Onboards a client or a project in one go, by `kind`.
  // 'client' (the default): { name, management: 'internal' | 'external', project_name?, linear_team?, linear_account? }.
  // Internal work is managed in Linear, so the client's initiative (and the project, in the team linear_team, inside it) is
  // made there first and the pm client and project are tied to them. External work only makes the pm client and project.
  // 'project': { client, project_name, linear_team, linear_account? }. The client has to be tied to a Linear initiative; the
  // project is made in Linear, in the team linear_team and inside that initiative, and the pm project follows it.
  // Either kind can also take `new_github_repo` { name?, owner?, private?, description?, account? }: an empty GitHub repository (private
  // unless private is false; named like the project when name is left out) made for the project, which then follows it.
  v1.post('/onboarding', route(async (req, res) => {
    const body = req.body || {};
    const kind = body.kind === undefined ? 'client' : onboardingKinds.includes(body.kind) ? body.kind : fail(400, `Kind must be one of ${onboardingKinds.join(', ')}`);
    if (kind === 'project') return onboardProject(body, res);
    const management = managements.includes(body.management) ? body.management : fail(400, `Management must be one of ${managements.join(', ')}`);
    const clientFields = clientInput({ name: body.name }, { creating: true });
    const projectName = text(body.project_name);
    const projectFields = projectName ? projectInput({ name: projectName }, { creating: true }) : null;
    if (await store.getClient(clientFields.slug)) fail(409, `A client called ${clientFields.slug} already exists`);
    if (body.new_github_repo && !projectFields) fail(400, 'A repository is made for the first project: give the project a name too');
    const repoPlan = body.new_github_repo ? await prepareRepo(body.new_github_repo, { fallbackName: projectFields.slug }) : null;
    let linear = null;
    let account = null;
    if (management === 'internal') {
      const teamKey = projectName ? text(body.linear_team) || fail(400, 'Choose the Linear team the project belongs to') : null;
      const wanted = body.linear_account ?? body.linear_account_id;
      if (wanted !== undefined && wanted !== null && wanted !== '') account = await store.findAccount('linear', wanted) || fail(400, `No connected Linear account ${wanted}`);
      const candidates = (await credentialsNow()).linear.filter((credential) => !account || credential.accountId === account.id);
      if (!candidates.length) fail(409, 'Connect a Linear account under Accounts first: internal work is managed in Linear');
      linear = await readWithCredentials(candidates, async (token, credential) => ({ ...await createInLinear({ name: clientFields.name, projectName, teamKey }, { token, fetch }), accountId: credential.accountId }),
        { what: 'Linear' }).catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    }
    // Whatever was made at Linear or GitHub already exists if a later step fails, so say where, rather than leave it unmentioned.
    const madeSoFar = (repo) => [linear && `the Linear initiative ${linear.initiative.url || linear.initiative.name}`, repo && repo.url].filter(Boolean).join(' and ');
    const repo = repoPlan ? await makeRepo(repoPlan).catch((error) => fail(error.status, linear ? `${error.message} (${madeSoFar(null)} was made; run this again to use it)` : error.message)) : null;
    let client;
    let project = null;
    try {
      client = await store.createClient({ ...clientFields, ...(linear && { linear_initiative: linear.initiative }) });
      if (projectFields) {
        project = await store.createProject({
          ...projectFields, client_id: client.id,
          ...(linear?.project && { linear_targets: [{ kind: 'project', id: linear.project.slugId, name: linear.project.name, url: linear.project.url }], linear_account_id: linear.accountId }),
          ...(repo && { github_repos: [repo.full_name], ...(repo.accountId && { github_account_id: repo.accountId }) })
        });
      }
    } catch (error) {
      if (!linear && !repo) throw error;
      fail(500, `${error.message} (${madeSoFar(repo)} ${linear && repo ? 'were' : 'was'} made${repo ? '; add the repository to the project in its settings' : '; run this again to use it'})`);
    }
    const synced = [project?.linear_targets?.length && 'linear', repo && 'github'].filter(Boolean);
    if (synced.length) await sync({ sources: synced }).catch(() => {});
    const made = (reused, name, kind) => `${reused.includes(kind) ? 'found' : 'made'} ${kind} ${name}`;
    const parts = linear ? [made(linear.reused, linear.initiative.name, 'initiative'), ...(linear.project ? [made(linear.reused, linear.project.name, 'project')] : [])] : [];
    res.status(201).json({
      client, project, linear: linear && { initiative: linear.initiative, project: linear.project, reused: linear.reused }, github: repo && { repo },
      message: `Added ${client.name}${project ? ` with ${project.name}` : ''}${parts.length ? `; at Linear ${parts.join(' and ')}` : ''}${repo ? `; at GitHub made ${repoLabel(repo)}` : ''}`
    });
  }));

  // -------------------------------------------------------------------------------------------------------- projects

  v1.get('/projects', route(async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    res.json(await store.listProjects({ clientId: client?.id, status: req.query.status || 'active' }));
  }));

  v1.post('/projects', route(async (req, res) => {
    const body = req.body || {};
    const client = await findClient(body.client_id ?? body.client ?? fail(400, 'A project needs a client'));
    const input = { ...projectInput(body, { creating: true }), ...await accountInput(body) };
    if (await store.findProject(client.id, input.slug)) fail(409, `${client.name} already has a project called ${input.slug}`);
    const project = await store.createProject({ ...input, client_id: client.id });
    if (project.github_repos?.length || project.clickup_targets?.length || project.linear_targets?.length || project.jira_targets?.length) await sync({ sources: ['github', 'clickup', 'linear', 'jira'] }).catch(() => {});
    res.status(201).json(project);
  }));

  v1.get('/projects/:ref', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    if (req.query.brief === 'true') return res.json(project);
    const tasks = await store.listTasks({ projectId: project.id, state: req.query.state || 'open' });
    res.json({ ...project, tasks });
  }));

  v1.patch('/projects/:ref', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    const input = { ...projectInput(req.body || {}, { creating: false }), ...await accountInput(req.body || {}) };
    if (input.slug && input.slug !== project.slug && await store.findProject(project.client_id, input.slug)) fail(409, `That client already has a project called ${input.slug}`);
    const updated = await store.updateProject(project.id, input);
    const remoteFields = ['github_repos', 'clickup_targets', 'linear_targets', 'jira_targets', 'github_account_id', 'clickup_account_id', 'linear_account_id', 'jira_account_id', 'assigned_only'];
    if (remoteFields.some((field) => input[field] !== undefined)) await sync({ sources: ['github', 'clickup', 'linear', 'jira'] }).catch(() => {});
    res.json(updated);
  }));

  v1.delete('/projects/:ref', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    await store.deleteProject(project.id);
    res.status(204).end();
  }));

  // The client's week as text: done, in progress, coming up. `days` is how far back (and ahead) to look.
  v1.get('/clients/:ref/summary', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await clientSummary(store, client, { days: Math.min(Math.max(Number(req.query.days) || 7, 1), 90) }));
  }));

  // ---------------------------------------------------------------------------------------------------------- notes
  //
  // A client's or project's notes are a document or a folder in the notes folder. A project without its own uses its
  // client's, and says so (`fallback`).

  const notesFor = async (path, fallback) => {
    if (!settings.notesRoot) return { path: null, kind: null, fallback, files: [] };
    if (!path) return { path: null, kind: null, fallback, files: [] };
    return { path, kind: await notesKind(settings.notesRoot, path), fallback, files: await listNotesFiles(settings.notesRoot, path) };
  };

  v1.get('/clients/:ref/notes', route(async (req, res) => {
    const client = await findClient(req.params.ref);
    res.json(await notesFor(client.notes_folder, false));
  }));

  v1.get('/projects/:ref/notes', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    if (project.notes_file) return res.json(await notesFor(project.notes_file, false));
    const client = await findClient(project.client_id);
    return res.json(await notesFor(client.notes_folder, Boolean(client.notes_folder)));
  }));

  // `pm agent` sends the notes folder's markdown files when this pm cannot read it (the cloud one). The folder is replaced by
  // what is sent, then the notes are linked to clients again.
  v1.put('/notes/snapshot', route(async (req, res) => {
    if (!settings.notesFromAgent || !settings.notesRoot) fail(409, 'This pm reads the notes folder directly, so nothing needs to be sent');
    const files = Array.isArray(req.body?.files) ? req.body.files : fail(400, 'files is required');
    const result = await replaceNotes(settings.notesRoot, files);
    if (text(req.body.root)) await store.setSetting('notes_root_host', text(req.body.root).slice(0, 500));
    const synced = await sync({ sources: ['markdown'] }).catch((error) => ({ error: error.message }));
    res.json({ ...result, synced });
  }));

  // Documents and folders in the notes folder that no client has yet, to turn into clients or link to one.
  v1.get('/notes/unlinked', route(async (req, res) => {
    if (!settings.notesRoot) return res.json([]);
    const claimed = new Set();
    for (const client of await store.listClients({ includeArchived: true })) if (client.notes_folder) claimed.add(client.notes_folder);
    for (const project of await store.listProjects({ status: 'all' })) if (project.notes_file) claimed.add(project.notes_file);
    return res.json(await findUnlinked(settings.notesRoot, claimed));
  }));

  // --------------------------------------------------------------------------------------------------------- pm notes
  //
  // Notes written in pm (pm-notes.js). `pm agent` mirrors them into `~/.pm/notes/` on your Mac and sends back
  // what you change there. Saves carry the version they started from; an older one is refused with the current note.

  // What `pm agent` last said about syncing `~/.pm/notes/`: when, how it went, and which version of each note the files have.
  const readNotesSync = async () => {
    try { return JSON.parse(await store.getSetting('notes_sync') || 'null'); } catch { return null; }
  };
  const noteContext = async (notes = []) => {
    const taskIds = [...new Set(notes.map((note) => note.task_id).filter(Boolean))];
    return {
      synced: (await readNotesSync())?.synced ?? null,
      clients: await store.listClients({ includeArchived: true }),
      projects: await store.listProjects({ status: 'all' }),
      tasks: (await Promise.all(taskIds.map((id) => store.getTask(id)))).filter(Boolean)
    };
  };
  const showNote = async (note, options = {}) => presentNote(note, { ...await noteContext([note]), ...options });
  const findNote = async (id) => {
    const note = await store.getPmNote(id);
    return note && !note.deleted ? note : fail(404, 'Note not found');
  };
  const noteContent = (value) => {
    if (typeof value !== 'string') fail(400, 'A note\'s content has to be text');
    if (Buffer.byteLength(value) > noteLimits.bytes) fail(413, 'Keep a note under 1 MB');
    return value;
  };
  const conflict = async (note) => {
    const error = new HttpError(409, 'This note changed somewhere else since you opened it');
    error.note = note && !note.deleted ? await showNote(note) : null;
    throw error;
  };
  const hasTie = (body) => ['task', 'project', 'client'].some((key) => body[key] !== undefined);
  // What a note is tied to, from `task`, `project` or `client` (the most specific one given). A task brings its project and
  // client, a project its client. None of them (or all null) is a standalone note.
  const tiesFrom = async (body) => {
    if (body.task) {
      const task = await findTask(body.task);
      return { task, project: task.project_id ? await store.getProject(task.project_id) : null, client: await store.getClient(task.client_id) };
    }
    if (body.project) {
      const project = await findProject(body.project);
      return { task: null, project, client: await store.getClient(project.client_id) };
    }
    if (body.client) return { task: null, project: null, client: await findClient(body.client) };
    return { task: null, project: null, client: null };
  };
  const tieColumns = ({ client, project, task }) => ({ client_id: client?.id ?? null, project_id: project?.id ?? null, task_id: task?.id ?? null });
  const takenPaths = async (except = null) => new Set((await store.listPmNotes({ includeDeleted: false })).filter((note) => note.id !== except).map((note) => note.path.toLowerCase()));

  // The Mac copy of the notes. GET: the agent, the last sync, how many notes are waiting for the next one and how many are
  // conflict copies. POST: asks the agent to sync now (poll GET /launches/:id for the result). POST /report: the agent's
  // word on a sync it just did.
  v1.get('/notes/sync', route(async (req, res) => {
    const report = await readNotesSync();
    const notes = await store.pmNoteVersions();
    res.json({
      agent: await agentStatus(),
      last: report && { at: report.at, host: report.host, ok: report.ok, error: report.error, summary: report.summary, sent: report.sent, received: report.received, conflicts: report.conflicts },
      notes: notes.length,
      waiting: report?.synced ? notes.filter((note) => macSync(note, report.synced) === 'waiting').length : null,
      conflict_copies: notes.filter((note) => isConflictCopy(note.path)).length
    });
  }));

  v1.post('/notes/sync', route(async (req, res) => {
    if (!(await agentStatus()).online) fail(409, 'The notes sync runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const launch = await store.createLaunch({ action: 'notes-sync', title: 'Sync notes' });
    res.status(202).json({ id: launch.id, status: launch.status });
  }));

  v1.post('/notes/sync/report', route(async (req, res) => {
    const report = readSyncReport(req.body);
    // A failed sync keeps what the last good one said about each file.
    if (!report.synced) report.synced = (await readNotesSync())?.synced ?? null;
    let value = JSON.stringify(report);
    // The setting is a TEXT column: past its limit, keep the status but not the per-note versions.
    if (value.length > 60_000) value = JSON.stringify({ ...report, synced: null });
    await store.setSetting('notes_sync', value);
    res.json({ ok: true });
  }));

  v1.get('/notes/pm', route(async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    const project = req.query.project ? await findProject(req.query.project) : null;
    const task = req.query.task ? await findTask(req.query.task) : null;
    const notes = await store.listPmNotes({ includeDeleted: req.query.deleted === 'true', clientId: client?.id, projectId: project?.id, taskId: task?.id });
    const context = await noteContext(notes);
    res.json(notes.map((note) => presentNote(note, { ...context, content: req.query.content === 'true' })));
  }));

  v1.get('/notes/pm/:id', route(async (req, res) => res.json(await showNote(await findNote(req.params.id)))));

  // The projects (not finished) and open tasks of the note's client, for the side of the note; only the project's when the note is tied to one.
  v1.get('/notes/pm/:id/outline', route(async (req, res) => {
    const note = await findNote(req.params.id);
    const client = note.client_id ? await store.getClient(note.client_id) : null;
    if (!client) return res.json(noteOutline(note));
    const projects = await store.listProjects({ clientId: client.id, status: 'all' });
    const tasks = await store.listTasks({ clientId: client.id, ...(note.project_id && { projectId: note.project_id }), state: 'open', limit: 2000 });
    res.json(noteOutline(note, { client, projects, tasks }));
  }));

  // A new note tied to `task`, `project`, `client` or nothing, filed in its ties' folders and named from its title. With
  // `path` (a file you made on the Mac, sent by the agent) it goes there, tied by its folders unless ties are given.
  v1.post('/notes/pm', route(async (req, res) => {
    const body = req.body || {};
    const content = body.content === undefined ? null : noteContent(body.content);
    let notePath;
    let ties;
    if (body.path !== undefined) {
      notePath = cleanPmNotePath(body.path) || fail(400, 'A note path is a relative .md file');
      if (hasTie(body)) ties = await tiesFrom(body);
      else {
        const context = await noteContext();
        ties = { task: null, ...placeNote(notePath, context.clients, context.projects) };
      }
    } else {
      ties = await tiesFrom(body);
      notePath = freePath(pathFor(ties, fileNameFor(text(body.title) || 'Untitled', ties.task)), await takenPaths());
    }
    const initial = content ?? `# ${text(body.title) || 'Untitled'}\n\n`;
    const note = await store.createPmNote({ path: notePath, content: initial, hash: contentHash(initial), ...tieColumns(ties) });
    if (!note) await conflict(await store.getPmNoteByPath(notePath));
    res.status(201).json(await showNote(note));
  }));

  // ------------------------------------------------------------------------------------------------------- workflows
  //
  // The Meeting workflow: a note for a client (and one of its projects), with an agenda, notes and action items to fill in.
  // `date` is the day it is for (YYYY-MM-DD, default today), `title` replaces "Meeting <date>".
  v1.post('/workflows/meeting', route(async (req, res) => {
    const body = req.body || {};
    const client = await findClient(body.client ?? fail(400, 'A meeting needs a client'));
    const project = body.project ? await findProject(body.project) : null;
    if (project && project.client_id !== client.id) fail(400, `${project.name} is not one of ${client.name}'s projects`);
    const date = body.date === undefined ? new Date().toISOString().slice(0, 10) : /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : fail(400, 'date has to be YYYY-MM-DD');
    const { title, content } = meetingNote({ title: text(body.title), date, client, project });
    const ties = { task: null, project, client };
    const notePath = freePath(pathFor(ties, fileNameFor(title)), await takenPaths());
    const note = await store.createPmNote({ path: notePath, content, hash: contentHash(content), ...tieColumns(ties) });
    if (!note) await conflict(await store.getPmNoteByPath(notePath));
    res.status(201).json(await showNote(note));
  }));

  // Saves the text and/or reties the note (`task`, `project` or `client`; all null for standalone), which moves its file.
  v1.put('/notes/pm/:id', route(async (req, res) => {
    const body = req.body || {};
    const current = await findNote(req.params.id);
    const changes = {};
    if (body.content !== undefined) Object.assign(changes, { content: noteContent(body.content), hash: contentHash(body.content) });
    if (body.path !== undefined) changes.path = cleanPmNotePath(body.path) || fail(400, 'A note path is a relative .md file');
    if (hasTie(body)) {
      const ties = await tiesFrom(body);
      Object.assign(changes, tieColumns(ties));
      if (body.path === undefined) {
        // Same file name, in the new ties' folders; a task's key in front of it follows the task.
        const oldTask = current.task_id ? await store.getTask(current.task_id) : null;
        let stem = current.path.split('/').pop().replace(/\.md$/i, '');
        const oldKey = oldTask ? taskKey(oldTask) : '';
        if (oldKey && stem.startsWith(`${oldKey} `)) stem = stem.slice(oldKey.length + 1);
        const wanted = pathFor(ties, fileNameFor(stem, ties.task));
        changes.path = wanted.toLowerCase() === current.path.toLowerCase() ? current.path : freePath(wanted, await takenPaths(current.id));
      }
    }
    if (!Object.keys(changes).length) return res.json(await showNote(current));
    // A save that was already applied (its answer was lost on the way back, so the client sent it again) is not a conflict with itself.
    if (body.base_version != null && Number(body.base_version) !== current.version && changes.content === current.content
      && Object.keys(changes).every((key) => key === 'content' || key === 'hash')) return res.json(await showNote(current));
    const saved = await store.updatePmNote(current.id, changes, body.base_version ?? null)
      .catch((error) => (error.code === 'ER_DUP_ENTRY' ? fail(409, 'Another note already has that name') : Promise.reject(error)));
    if (!saved) await conflict(await store.getPmNote(current.id));
    res.json(await showNote(saved));
  }));

  v1.delete('/notes/pm/:id', route(async (req, res) => {
    const current = await findNote(req.params.id);
    if (!await store.deletePmNote(current.id, req.query.base_version ?? null)) await conflict(await store.getPmNote(current.id));
    res.status(204).end();
  }));

  // Highlighted text (or the whole note) → tasks: AI (run by `pm agent`, like plans) proposes them; you review them and create the ones you
  // want with POST /tasks. The answer is read with GET /notes/pm/suggestions/:launch.
  v1.post('/notes/pm/:id/tasks', route(async (req, res) => {
    const note = await showNote(await findNote(req.params.id));
    // Nothing highlighted: the whole note.
    const highlighted = String(req.body?.selection ?? '').trim();
    const selection = highlighted || String(note.content ?? '').trim() || fail(400, 'The note is empty: write something first');
    if (selection.length > 20000) fail(400, highlighted ? 'Highlight less text: up to 20,000 characters' : 'The note is longer than 20,000 characters: highlight the part to turn into tasks');
    if (!(await agentStatus()).online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const project = note.project ? await store.getProject(note.project.id) : null;
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const request = noteTasksRequest({ selection, note, project, model: planning.claude_model || null, whole: !highlighted });
    const launch = await store.createLaunch({ projectId: project?.id ?? null, action: 'ai', title: `Tasks from ${note.title}`, options: { purpose: 'note-tasks', note_id: note.id, request } });
    res.status(202).json({ id: launch.id, status: launch.status });
  }));

  v1.get('/notes/pm/suggestions/:launch', route(async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    if (!launch || launch.action !== 'ai' || launch.options?.purpose !== 'note-tasks') fail(404, 'Suggestion not found');
    const project = launch.project_id ? await store.getProject(launch.project_id) : null;
    res.json({
      id: launch.id, status: launch.status, note_id: launch.options.note_id, project: project ? { id: project.id, name: project.name, client_slug: project.client_slug } : null,
      tasks: launch.status === 'done' ? readNoteTasks(launch.output) : [],
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  }));

  // A call transcript (recorded and transcribed by the Mac app) → AI's Summary, Decisions and Action items, or its guess at who
  // Speaker 1, 2… are. Both run through `pm agent`, like tasks from a note, and are read with GET /notes/pm/ai/:launch.
  const askAboutTranscript = async (req, purpose, build, title) => {
    const note = await showNote(await findNote(req.params.id));
    const transcript = String(note.content ?? '').trim() || fail(400, 'The note is empty');
    if (transcript.length > transcriptLimit) fail(400, 'The transcript is too long for AI');
    if (!(await agentStatus()).online) fail(409, 'AI runs through pm agent on your Mac, and it is not running. Start it with `pm agent install`');
    const planning = await loadPlanning(store, req.authUserId ?? null).catch(() => ({}));
    const extra = build(note, transcript, planning.claude_model || null);
    return store.createLaunch({ projectId: note.project?.id ?? null, action: 'ai', title: `${title} ${note.title}`, options: { purpose, note_id: note.id, ...extra } });
  };

  v1.post('/notes/pm/:id/call-summary', route(async (req, res) => {
    const launch = await askAboutTranscript(req, 'call-summary', (note, transcript, model) => ({ request: callSummaryRequest({ note, transcript, model }) }), 'Summary of');
    res.status(202).json({ id: launch.id, status: launch.status });
  }));

  v1.post('/notes/pm/:id/speaker-names', route(async (req, res) => {
    const launch = await askAboutTranscript(req, 'speaker-names', (note, transcript, model) => {
      const labels = speakerLabels(transcript);
      if (!labels.length) fail(400, 'This note has no Speaker 1, 2… to name');
      return { labels, request: speakerNamesRequest({ note, transcript, labels, model }) };
    }, 'Speaker names for');
    res.status(202).json({ id: launch.id, status: launch.status });
  }));

  v1.get('/notes/pm/ai/:launch', route(async (req, res) => {
    const launch = await store.getLaunch(req.params.launch);
    const purpose = launch?.options?.purpose;
    if (!launch || launch.action !== 'ai' || !['call-summary', 'speaker-names'].includes(purpose)) fail(404, 'Answer not found');
    const done = launch.status === 'done';
    res.json({
      id: launch.id, status: launch.status, purpose, note_id: launch.options.note_id,
      summary: done && purpose === 'call-summary' ? readCallSummary(launch.output) : null,
      speakers: done && purpose === 'speaker-names' ? readSpeakerNames(launch.output, launch.options.labels ?? []) : null,
      message: launch.status === 'failed' ? launch.message : launch.status === 'expired' ? 'pm agent did not pick this up. Is it running?' : null
    });
  }));

  // ----------------------------------------------------------------------------------------------------------- tasks

  v1.get('/tasks', route(async (req, res) => {
    const client = req.query.client ? await findClient(req.query.client) : null;
    const project = req.query.project && req.query.project !== 'none' ? await findProject(req.query.project) : null;
    res.json(await store.listTasks({
      clientId: client?.id,
      projectId: req.query.project === 'none' ? 'none' : project?.id,
      source: taskSourceNames.includes(req.query.source) ? req.query.source : undefined,
      state: req.query.state || 'open',
      focus: req.query.focus === 'true',
      scheduled: req.query.scheduled === 'true',
      finishedSince: text(req.query.finished_since),
      linkedPullRequests: req.query.linked_prs === 'true',
      q: text(req.query.q),
      limit: req.query.limit
    }));
  }));

  // With the task's prompt and branch, and the T3 threads pm started for it before (so a launch can reopen one), and the app
  // an agent would start in (`agent_app`: the project's choice, else the account's). Subtasks go in too: the page lists them,
  // and the prompt hands them to the agent as part of the work.
  const taskForLaunch = async (task) => {
    const subtasks = await store.listSubtasks(task);
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const agentApp = project?.agent_app || (await store.getSetting('agent_app')) || defaultAgentApp;
    return { ...task, subtasks, ...promptFor({ ...task, subtasks }), threads: await store.launchResults(task.id, 't3'), agent_app: agentApps.includes(agentApp) ? agentApp : defaultAgentApp };
  };

  // The task pm holds for a link to an issue at its source (`?url=https://github.com/acme/site/issues/7`): what a chip shows.
  v1.get('/tasks/lookup', route(async (req, res) => {
    res.json((await taskForLink(store, text(req.query.url))) || fail(404, 'pm has no task for that link'));
  }));

  v1.get('/tasks/:id', route(async (req, res) => {
    const task = await findTask(req.params.id);
    // Also the pull requests that name this task, and what the agent last saw of its threads.
    res.json({ ...await taskForLaunch(task), pull_requests: await store.listLinkedPullRequests(task), thread_states: await store.listThreads(task.id) });
  }));

  // `focus` and `planned_for` work for every task. `status` (open, in_progress, done, dropped), `due_date`, `body` (the description,
  // as Markdown) and `project` (the project to move it to: Linear only) change it at its source.
  // The pull request a task is about: the task itself when it is one, else the open pull request that names it.
  async function pullRequestOf(task) {
    const pull = task.kind === 'pr' ? task : (await store.listLinkedPullRequests(task))[0];
    if (!pull) fail(404, 'This task has no open pull request');
    if (pull.source !== 'github') fail(409, 'Pull requests are a GitHub thing');
    return pull;
  }

  /** Reads a pull request live, with the account that reads its project. */
  async function readPullRequest(pull, use) {
    const [repo, number] = String(pull.external_id).split('#');
    const project = pull.project_id ? await store.getProject(pull.project_id) : null;
    const credentials = await credentialsNow();
    const candidates = project ? credentialsFor(project, 'github', credentials) : credentials.github;
    return readWithCredentials(candidates, (token) => use({ repo, number, token }), { what: `GitHub ${pull.external_id}` })
      .catch((error) => fail(error.status === 404 ? 404 : 502, error.message));
  }

  // Where a task's pull request stands, live: its checks, the review threads still open, and what was asked for.
  v1.get('/tasks/:id/pull-request', route(async (req, res) => {
    const pull = await pullRequestOf(await findTask(req.params.id));
    res.json(await readPullRequest(pull, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch })));
  }));

  /** The prompt that sends an agent back to the task's pull request: to fix its checks (fix_ci) or answer its review (address_review). */
  async function followUpFor(task, kind) {
    if (!followUps.includes(kind)) fail(400, `kind must be one of ${followUps.join(', ')}`);
    const pull = await pullRequestOf(task);
    const details = await readPullRequest(pull, ({ repo, number, token }) => pullRequestDetails(repo, number, { token, fetch }));
    const ref = task.source === 'github' && task.kind === 'issue' ? `#${String(task.external_id).split('#').pop()}` : task.source === 'linear' || task.source === 'jira' ? task.external_id : null;
    return followUpPrompt(kind, details, { ref });
  }

  // The follow-up prompt as text, to copy.
  v1.get('/tasks/:id/pull-request/prompt', route(async (req, res) => res.json({ kind: req.query.kind, prompt: await followUpFor(await findTask(req.params.id), req.query.kind) })));

  // Runs the pull request's failed checks again.
  v1.post('/tasks/:id/pull-request/rerun', route(async (req, res) => {
    const pull = await pullRequestOf(await findTask(req.params.id));
    const suites = await readPullRequest(pull, async ({ repo, number, token }) => rerunFailedChecks(await pullRequestDetails(repo, number, { token, fetch }), { token, fetch }));
    if (suites) sync({ sources: ['github'], projectIds: pull.project_id ? [pull.project_id] : null }).catch(() => {});
    res.json({ rerun: suites, message: suites ? `Asked GitHub to run ${suites === 1 ? 'the failed checks' : `${suites} failed check suites`} again` : 'No check is failing, so nothing was run again' });
  }));

  // Changed at the source with the account that reads the task's project (falling back to the others, as a sync does).
  const writeAtSource = async (task, write) => {
    const project = task.project_id ? await store.getProject(task.project_id) : null;
    const credentials = await credentialsNow();
    const candidates = project ? credentialsFor(project, task.source, credentials) : credentials[task.source];
    return readWithCredentials(candidates, (token, credential) => write(token, credential),
      { what: `${providerLabels[task.source]} ${task.external_id}` })
      .catch((error) => fail(error.status === 409 ? 409 : 502, error.message));
  };

  // Deletes a task at its source (Linear, ClickUp, Jira) and from pm. GitHub cannot delete issues through its API, so there the issue is
  // closed as not planned instead. Pull requests are left alone. Nothing can be undone from here: the clients ask first.
  v1.delete('/tasks/:id', route(async (req, res) => {
    const task = await findTask(req.params.id);
    if (task.kind === 'pr') fail(409, 'Pull requests are closed or merged on GitHub, not deleted');
    const atSource = (write) => writeAtSource(task, write);
    if (task.source === 'github') {
      const result = await atSource((token, credential) => writers.github(task, 'dropped', { token, credential, fetch }));
      await store.updateTask(task.id, { status: String(result.status).slice(0, 64), state: stateForStatus.dropped });
      sync({ sources: ['github'] }).catch(() => {});
      return res.json({ id: task.id, deleted: false, dropped: true, message: `GitHub cannot delete issues, so ${task.external_id} was closed as not planned` });
    }
    const remove = deleters[task.source] || fail(409, `pm can't delete ${providerLabels[task.source] || task.source} tasks`);
    const result = await atSource((token, credential) => remove(task, { token, credential, fetch }));
    await store.deleteTask(task.id);
    res.json({ id: task.id, deleted: true, dropped: false, message: result.message });
  }));

  v1.patch('/tasks/:id', route(async (req, res) => {
    const task = await findTask(req.params.id);
    const body = req.body || {};
    if (body.focus !== undefined) await store.updateTask(task.id, { focus: Boolean(body.focus) });
    // A day pm keeps for the task, to plan around; it never changes at the source.
    if (body.planned_for !== undefined) {
      if (body.planned_for !== null && !/^\d{4}-\d{2}-\d{2}$/.test(body.planned_for)) fail(400, 'planned_for must be a day like 2026-12-31, or null to clear it');
      await store.updateTask(task.id, { planned_for: body.planned_for });
    }
    const atSource = (write) => writeAtSource(task, write);
    let message = null;
    if (body.status !== undefined) {
      if (!taskStatuses.includes(body.status)) fail(400, `status must be one of ${taskStatuses.join(', ')}`);
      // GitHub, ClickUp, Linear and Jira: changed at the source.
      const write = writers[task.source] || fail(409, `pm can't change ${task.source} tasks`);
      const result = await atSource((token, credential) => write(task, body.status, { token, credential, fetch }));
      await store.updateTask(task.id, { status: String(result.status).slice(0, 64), state: stateForStatus[body.status] });
      message = result.message;
      sync({ sources: [task.source] }).catch(() => {});
    }
    // The due date (YYYY-MM-DD, or null to clear it) is the source's, so it is changed there: ClickUp, Linear and Jira.
    if (body.due_date !== undefined) {
      const due = dueDateInput(body.due_date);
      if (due.error) fail(400, due.error);
      if (task.source === 'github') fail(409, 'GitHub issues have no due date of their own (a milestone has one). Set it on the milestone at GitHub');
      const write = dueWriters[task.source] || fail(409, `pm can't change the due date of ${task.source} tasks`);
      if (task.kind === 'pr') fail(409, 'Pull requests have no due date');
      await atSource((token, credential) => write(task, due.day, { token, credential, fetch }));
      await store.updateTask(task.id, { due_date: due.day });
      message = due.day ? `Due ${task.external_id} on ${due.day}` : `Cleared the due date of ${task.external_id}`;
      sync({ sources: [task.source] }).catch(() => {});
    }
    // The description, as Markdown, is the source's too: GitHub, ClickUp and Linear (Jira keeps its own document format).
    if (body.body !== undefined) {
      if (body.body !== null && typeof body.body !== 'string') fail(400, 'body must be the description as text, or null to clear it');
      const text = (body.body ?? '').replace(/\r\n/g, '\n');
      if (text.length > 100_000) fail(400, 'Keep the description under 100,000 characters');
      const write = bodyWriters[task.source] || fail(409, `pm can't change the description of ${providerLabels[task.source] || task.source} tasks`);
      await atSource((token, credential) => write(task, text, { token, credential, fetch }));
      await store.updateTask(task.id, { body: text.trim() ? text : null });
      message = `Changed the description of ${task.external_id}`;
      sync({ sources: [task.source] }).catch(() => {});
    }
    // Moving to another project changes where the task is at its source, so the next sync keeps it there (Linear only).
    const projectRef = body.project_id ?? body.project;
    if (projectRef !== undefined) {
      const target = await findProject(projectRef ?? fail(400, 'Choose the project to move the task to'));
      if (target.id === task.project_id) fail(409, `${task.external_id} is already in ${target.name}`);
      if (task.kind === 'pr') fail(409, 'Pull requests stay where they are');
      const move = moveWriters[task.source] || fail(409, `pm can only move Linear tasks to another project. ${providerLabels[task.source] || task.source} tasks stay where they were made`);
      const place = linearTargetOf(target) || fail(409, `${target.name} does not follow a Linear project or team yet. Connect one in the project's settings`);
      const result = await atSource((token, credential) => move(task, place, { token, credential, fetch }));
      await store.moveTask(task.id, { client_id: target.client_id, project_id: target.id, scope: `${task.source}:project:${target.id}`, ...result });
      message = `Moved ${result.external_id} to ${target.name}`;
      sync({ sources: [task.source] }).catch(() => {});
    }
    const updated = await store.getTask(task.id);
    res.json(updated ? { ...updated, ...(message && { message }) } : { ...task, deleted: true });
  }));

  // Where a project's new tasks can go (its repository, ClickUp lists, Linear teams and projects), the first being the default,
  // and `assignees`: who "me" is at each of those sources (the login of the account that makes the task).
  v1.get('/projects/:ref/destinations', route(async (req, res) => {
    const project = await findProject(req.params.ref);
    const credentials = await credentialsNow();
    const found = await destinationsFor(project, credentials, { fetch });
    res.json({ ...found, assignees: await assigneesFor(project, found.destinations, credentials, { fetch }) });
  }));

  // Makes a task at its source: { project, title, body?, due_date?, destination?: { source, kind, id }, assign_to_me? (default true) }.
  // Without a destination, the project's first is used (Linear, then ClickUp, then GitHub). due_date (YYYY-MM-DD) is for ClickUp and Linear. The new task is added to pm straight away.
  v1.post('/tasks', route(async (req, res) => {
    const body = req.body || {};
    const title = String(body.title ?? '').trim();
    if (!title) fail(400, 'A task needs a title');
    if (title.length > 500) fail(400, 'Keep the title under 500 characters');
    const due = dueDateInput(body.due_date);
    if (due.error) fail(400, due.error);
    const project = await findProject(body.project_id ?? body.project ?? fail(400, 'Choose a project'));
    const credentials = await credentialsNow();
    const { destinations, problems } = await destinationsFor(project, credentials, { fetch });
    if (!destinations.length) fail(409, problems[0] || `${project.name} is not connected to GitHub, ClickUp or Linear yet. Connect one in the project's settings${project.jira_targets?.length ? ' (pm reads Jira issues but cannot make them)' : ''}`);
    const wanted = body.destination;
    const destination = wanted
      ? destinations.find((item) => item.source === wanted.source && item.kind === wanted.kind && String(item.id) === String(wanted.id)) || fail(400, 'That is not one of this project\'s destinations')
      : destinations[0];
    if (due.day && destination.source === 'github') fail(400, 'GitHub issues have no due date. Leave it empty, or make the task in ClickUp or Linear');
    const created = await createTask(project, destination, { title, body: String(body.body ?? '').trim() || null, assignToMe: body.assign_to_me !== false, dueDate: due.day }, credentials, { fetch })
      .catch((error) => fail([400, 409].includes(error.status) ? error.status : 502, error.message));
    await store.upsertTask({ ...created, client_id: project.client_id, project_id: project.id, source: destination.source, scope: scopeFor(project, destination), seen_at: sqlTime() }, { quiet: true });
    sync({ sources: [destination.source] }).catch(() => {});
    res.status(201).json({ ...await store.getTaskByExternalId(destination.source, created.external_id), message: `Created ${created.external_id} in ${destination.label.replace(/^[^·]+· /, '')}` });
  }));

  // ------------------------------------------------------------------------------------------------------------- biz
  //
  // Optional: with a Biz account connected (Accounts), pm lists Biz's clients and ties pm clients to them. Linking only
  // records Biz's client id on the pm client; nothing is ever written to Biz.

  const bizSuggestion = (bizClient, unlinked) => unlinked.find((client) => client.slug === slugify(bizClient.name) || client.name.toLowerCase() === String(bizClient.name).toLowerCase()) ?? null;

  async function bizClients() {
    const credentials = await credentialsNow();
    if (!credentials.biz.length) return { connected: false, clients: [] };
    const found = await readWithCredentials(credentials.biz, (token) => listBizClients(token, { oauth, fetch }), { what: 'Biz' }).catch((error) => fail(502, error.message));
    const ours = await store.listClients({ includeArchived: true });
    const linked = new Map(ours.filter((client) => client.biz_client_id).map((client) => [client.biz_client_id, client]));
    const unlinked = ours.filter((client) => !client.biz_client_id);
    return {
      connected: true,
      clients: found.map((bizClient) => {
        const own = linked.get(bizClient.id);
        const suggested = own ? null : bizSuggestion(bizClient, unlinked);
        return { ...bizClient, client: own ? { slug: own.slug, name: own.name } : null, suggested: suggested ? { slug: suggested.slug, name: suggested.name } : null };
      })
    };
  }

  v1.get('/biz/clients', route(async (req, res) => res.json(await bizClients())));

  // Creates a pm client for each Biz client that has none (`ids` picks some), or links it to the pm client with the same
  // name when there is one.
  v1.post('/biz/import', route(async (req, res) => {
    const { connected, clients } = await bizClients();
    if (!connected) fail(409, 'Connect Biz under Accounts first');
    const wanted = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : null;
    const unlinked = (await store.listClients({ includeArchived: true })).filter((client) => !client.biz_client_id);
    const created = [];
    const linked = [];
    for (const bizClient of clients.filter((item) => !item.client && (!wanted || wanted.has(item.id)))) {
      const match = bizSuggestion(bizClient, unlinked);
      if (match) {
        unlinked.splice(unlinked.indexOf(match), 1);
        linked.push(await store.updateClient(match.id, { biz_client_id: bizClient.id }));
        continue;
      }
      let slug = slugify(bizClient.name) || 'client';
      for (let suffix = 2; await store.getClient(slug); suffix += 1) slug = `${slugify(bizClient.name) || 'client'}-${suffix}`;
      created.push(await store.createClient({ slug, name: bizClient.name, biz_client_id: bizClient.id }));
    }
    res.json({ created, linked });
  }));

  v1.use(planningRoutes({ store, credentialsNow, fetch, google, agentStatus }));

  // ---------------------------------------------------------------------------------------------------------- search
  //
  // One box for everything: tasks (title, id, section), projects and clients (name), and notes files (file name; their
  // contents are not read).

  // Searching reads an index kept in memory (search-index.js), made again after a sync or a write, not the database and the
  // notes folder on every keystroke.
  const searchIndex = createSearchIndex({ store, pulse, notesRoot: () => settings.notesRoot, listFiles: markdownFiles });

  v1.get('/search', route(async (req, res) => {
    const q = text(req.query.q);
    if (!q || q.length < 2) return res.json({ tasks: [], projects: [], clients: [], notes: [] });
    return res.json(await searchIndex.search(q));
  }));

  // ---------------------------------------------------------------------------------------------------------- changes
  //
  // What changed at GitHub, ClickUp and Linear between syncs: new tasks, started, finished, reopened, cleared (closed or
  // no longer yours). `unseen` counts those since you last looked; POST /changes/seen says you have.

  v1.get('/changes', route(async (req, res) => {
    const seenAt = await store.getSetting('changes_seen_at');
    const events = (await store.listEvents({ limit: req.query.limit })).map((event) => ({ ...event, unseen: !seenAt || event.created_at > seenAt }));
    res.json({ events, unseen: events.filter((event) => event.unseen).length, seen_at: seenAt });
  }));

  v1.post('/changes/seen', route(async (req, res) => {
    await store.setSetting('changes_seen_at', new Date().toISOString());
    res.json({ unseen: 0 });
  }));

  // ------------------------------------------------------------------------------------------------------------ sync

  v1.get('/sync', route(async (req, res) => res.json(await store.listSyncRuns())));

  // What an app polls while it is open: `version` changes whenever something it shows did, so it reads again only then.
  // `?viewing=1` says it is on screen, which makes the timed sync (and `pm agent`) work faster while someone is looking.
  v1.get('/pulse', route(async (req, res) => {
    if (req.query.viewing === '1') pulse.view();
    res.json({ version: pulse.version(), viewing: pulse.viewing(), synced_at: pulse.syncedAt() });
  }));

  v1.post('/sync', route(async (req, res) => {
    const requested = [req.body?.source, req.query.source].find(Boolean);
    if (requested && !sourceNames.includes(requested)) fail(400, `Source must be one of ${sourceNames.join(', ')}`);
    // `project` (id or slug) or `client` (slug) reads only that project's, or that client's projects', tasks from their sources
    // (what a pull to refresh on that page does); notes folders are not read, since they hold no tasks.
    const scope = [req.body?.project ?? req.query.project, req.body?.client ?? req.query.client];
    if (scope[0] || scope[1]) {
      const projectIds = scope[0]
        ? [(await findProject(scope[0])).id]
        : (await store.listProjects({ clientId: (await findClient(scope[1])).id, status: 'all' })).map((project) => project.id);
      const remote = sourceNames.filter((name) => name !== 'markdown');
      return res.json(await sync({ sources: requested ? [requested] : remote, projectIds }));
    }
    res.json(await sync({ sources: requested ? [requested] : sourceNames }));
  }));

  // -------------------------------------------------------------------------------------------------------- launches
  //
  // The API runs in Docker, so it cannot start anything on your Mac. A launch is queued here and `pm agent`, running on
  // the Mac, claims it, starts the agent (T3, Claude Code or Codex), Rex tab, or editor, and reports back.

  // `pm agent` checks on the T3 threads pm started (they live on the Mac) and reports what it sees: which are working,
  // which are waiting for you, which have a pull request.
  v1.get('/threads/watch', route(async (req, res) => res.json(await store.threadsToWatch())));

  v1.post('/threads/report', route(async (req, res) => {
    const reports = [];
    for (const item of Array.isArray(req.body?.threads) ? req.body.threads.slice(0, 100) : []) {
      if (!item?.task_id || !text(item.thread_id) || !(await store.getTask(item.task_id))) continue;
      reports.push({
        task_id: Number(item.task_id), thread_id: text(item.thread_id).slice(0, 64), link: text(item.link) || '', title: text(item.title),
        status: ['working', 'needs_you', 'idle', 'settled'].includes(item.status) ? item.status : 'idle',
        pending_requests: Math.max(0, Number(item.pending_requests) || 0), pr_url: text(item.pr_url), pr_state: text(item.pr_state)
      });
    }
    await store.saveThreads(reports);
    res.json({ saved: reports.length });
  }));

  // Whether `pm agent` is running on the Mac (it checks in whenever it polls for launches).
  v1.get('/agent', route(async (req, res) => res.json(await agentStatus())));

  v1.post('/launches', route(async (req, res) => {
    const body = req.body || {};
    if (!launchActions.includes(body.action)) fail(400, `Action must be one of ${launchActions.join(', ')}`);
    const task = body.task_id ? await findTask(body.task_id) : null;
    const project = task?.project_id ? await findProject(task.project_id) : body.project_id ? await findProject(body.project_id) : null;
    if (!task && !project) fail(400, 'A launch needs a task or a project');
    const repos = project?.repos || [];
    if (!repos.length) fail(409, `Set a repository folder on ${project ? project.name : 'the task\'s project'} first`);
    // `agent` starts an agent in the app that was asked for (`app`), else the project's, else the account's choice in Settings.
    let action = body.action;
    if (action === 'agent') {
      const app = text(body.app) || project?.agent_app || (await store.getSetting('agent_app')) || defaultAgentApp;
      if (!agentApps.includes(app)) fail(400, `app must be one of ${agentApps.join(', ')}`);
      action = app;
    }
    const isAgent = agentApps.includes(action);
    // With several folders a launch has to say which one (`repo`), except for a T3 thread that only switches to one still
    // open for the task, which pm finds in any of them.
    const repo = text(body.repo);
    if (repo && !repos.includes(repo)) fail(400, `${repo} is not one of ${project.name}'s folders`);
    const reopens = action === 't3' && !body.new_thread && body.followup === undefined && task && (await store.launchResults(task.id, 't3')).length > 0;
    if (repos.length > 1 && !repo && !reopens) fail(409, `${project.name} has ${repos.length} folders: choose which one (repo)`);
    // `new_thread`: start a fresh T3 thread even if one for this task is still open. `prompt`: the prompt as edited before
    // launching, instead of the task's own. `provider` and `model` override the project's choice for this thread (T3 only).
    // `followup` (fix_ci or address_review) sends the agent back to the task's pull request: the prompt is made here, from what
    // GitHub says is failing or was asked for, and the agent continues the pull request's own branch.
    let followupPrompt;
    if (body.followup !== undefined) {
      if (!isAgent) fail(400, 'A pull request follow-up starts an agent');
      followupPrompt = await followUpFor(task || fail(400, 'A follow-up needs a task'), body.followup);
    }
    const options = isAgent
      ? Object.fromEntries(Object.entries({
        new_thread: body.new_thread ? true : undefined, prompt: followupPrompt || text(body.prompt)?.slice(0, 60_000),
        provider: text(body.provider), model: text(body.model), followup: followupPrompt ? body.followup : undefined, repo
      }).filter(([, value]) => value !== undefined && value !== null))
      : repo ? { repo } : null;
    const launch = await store.createLaunch({ taskId: task?.id, projectId: project.id, action, title: task?.title || project.name, options });
    // An agent started for a task that is not started yet starts it too (in progress at its source, as the status menu does).
    // The launch is already queued, so a source that refuses (no in-progress status, no credentials) never stops it.
    let started = null;
    if (isAgent && task && task.kind !== 'pr' && task.state === 'open' && body.followup === undefined) {
      const write = writers[task.source];
      if (write) {
        try {
          const result = await writeAtSource(task, (token, credential) => write(task, 'in_progress', { token, credential, fetch }));
          await store.updateTask(task.id, { status: String(result.status).slice(0, 64), state: stateForStatus.in_progress });
          started = result.message;
          sync({ sources: [task.source] }).catch(() => {});
        } catch { /* the agent starts anyway */ }
      }
    }
    res.status(201).json({ launch, agent: await agentStatus(), ...(started && { message: started }) });
  }));

  // A pick: asks `pm agent` to show a Finder dialog on the Mac, since a browser never tells a page the full path of a
  // folder or file you choose. The web app polls GET /picks/:id for the path.
  v1.post('/picks', route(async (req, res) => {
    const kind = ['folder', 'file'].includes(req.body?.kind) ? req.body.kind : fail(400, 'kind must be folder or file');
    // Queued for later, a Finder dialog would pop up out of nowhere when the agent next starts, so don't queue one.
    const agent = await agentStatus();
    if (!agent.online) fail(409, 'pm agent is not running on your Mac, so it cannot show a Finder dialog. Run `pm agent install`, or type the path');
    const options = { kind, start: text(req.body?.start), extensions: Array.isArray(req.body?.extensions) ? req.body.extensions.map(String).slice(0, 10) : null };
    const pick = await store.createLaunch({ action: 'pick', title: text(req.body?.prompt) || `Choose a ${kind}`, options });
    res.status(201).json({ pick: presentPick(pick), agent });
  }));

  v1.get('/picks/:id', route(async (req, res) => {
    const pick = await store.getLaunch(req.params.id);
    if (!pick || pick.action !== 'pick') fail(404, 'Pick not found');
    res.json(presentPick(pick));
  }));

  v1.get('/launches/:id', route(async (req, res) => res.json((await store.getLaunch(req.params.id)) || fail(404, 'Launch not found'))));

  // The agent's poll: records that it is alive and hands it the next launch with everything needed to run it.
  v1.post('/launches/claim', route(async (req, res) => {
    await store.setSetting('agent_seen_at', new Date().toISOString());
    if (text(req.body?.host)) await store.setSetting('agent_host', text(req.body.host).slice(0, 255));
    const launch = await store.claimLaunch();
    // `viewing`: an app is open on someone's screen, so the agent keeps the Mac's side (notes, threads) closer in step.
    if (!launch) return res.json({ launch: null, viewing: pulse.viewing() });
    const task = launch.task_id ? await store.getTask(launch.task_id) : null;
    const project = launch.project_id ? await store.getProject(launch.project_id) : null;
    // A planning job carries the request for Claude (the facts, the rules, the answer's shape).
    const plan = launch.action === 'plan' ? await store.getPlan(launch.options?.plan_id) : null;
    // A question for AI (tasks from a note) carries its request; the answer comes back with the finish.
    const ai = launch.action === 'ai' ? launch.options?.request ?? null : null;
    return res.json({ launch, viewing: pulse.viewing(), task: task && await taskForLaunch(task), project, ...(plan?.request && { plan: { id: plan.id, ...plan.request } }), ...(ai && { ai }) });
  }));

  v1.post('/launches/:id/finish', route(async (req, res) => {
    const launch = (await store.getLaunch(req.params.id)) || fail(404, 'Launch not found');
    const output = req.body?.output !== undefined && launch.action === 'ai' ? req.body.output : null;
    res.json(await store.finishLaunch(launch.id, { ok: Boolean(req.body?.ok), message: req.body?.message, url: req.body?.url, output }));
  }));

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
