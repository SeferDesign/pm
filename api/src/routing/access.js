// What a write credential alone may not do. `email` covers the person's Gmail; `run` covers whatever makes their Mac run something with
// a prompt, or decides where it runs. A browser session and API_ACCESS_TOKEN have no scopes and may do both.
// Email, connected accounts, shared settings and agents are also the owner's alone: the first user made (SEED_USER_EMAIL's).

import { askedOfAi } from '../research-replies.js';

const rule = (methods, pattern, need = null, when = () => true) => ({ methods: methods.split(' '), pattern: new RegExp(`^${pattern}/?$`, 'i'), need, when });
const has = (body, ...names) => names.some((name) => body?.[name] !== undefined);

// What a project or client tells an agent, where it starts, and whether it merges.
const agentFields = ['instructions', 'auto_merge', 'auto_pr', 'ai_review', 'auto_fix', 'review_provider', 'review_model', 'base_branch', 'agent_app', 'research_app', 'agent_provider', 'agent_model'];

// A comment that starts an AI run, here or when the source's webhook reads it back: undo what a source would (escapes, entities, hidden text).
const startsAi = (text) => typeof text === 'string' && Boolean(askedOfAi(text
  .replace(/<!--[\s\S]*?-->|[\u200B-\u200D\u2060\uFEFF\\]/g, '')
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(sol|commat));/gi, (match, dec, hex, name) => (name ? (name.toLowerCase() === 'sol' ? '/' : '@') : String.fromCharCode(dec ? Number(dec) : parseInt(hex, 16))))));

const rules = [
  rule('GET HEAD POST PUT PATCH DELETE', '/email(/.*)?', 'email'),
  rule('POST', '/(launches|updates|picks)', 'run'),
  // The Tonight queue starts agents, writes to their threads and posts their answers.
  rule('POST DELETE', '/overnight(/.*)?', 'run'),
  // Merging is a change to the repository, as much as letting an agent make one.
  rule('POST', '/tasks/[^/]+/pull-request/merge', 'run'),
  // A review starts an agent on your Mac, and sending its findings writes to one.
  rule('POST', '/tasks/[^/]+/reviews(/.*)?', 'run'),
  rule('PUT', '/tasks/[^/]+/schedule', 'run', (body) => Boolean(body?.agent)),
  rule('POST', '/tasks', 'run', (body) => Boolean(body?.schedule?.agent)),
  rule('PATCH', '/settings', 'run', (body) => has(body, 'pm_repo', 'design_tools', 'agent_app', 'research_app')),
  rule('POST PATCH', '/projects(/[^/]+)?', 'run', (body) => has(body, 'repos', 'repo_path', ...agentFields)),
  rule('POST PATCH', '/clients(/[^/]+)?', 'run', (body) => has(body, ...agentFields)),
  rule('POST', '/tasks/[^/]+/comments', 'run', (body) => startsAi(body?.body)),
  // What `pm agent` does: take queued prompts and say what came of them.
  rule('POST', '/launches/(claim|recover)', 'run'),
  rule('POST', '/launches/[^/]+/(progress|finish)', 'run'),
  rule('POST', '/threads/(adopt|report)', 'run'),
  rule('PUT', '/agent/skills', 'run')
];

const ownerRules = [
  rule('PATCH', '/settings'),
  rule('POST PUT PATCH DELETE', '/accounts(/.*)?'),
  rule('GET HEAD', '/accounts/[^/]+/(repos|owners|locations|workspaces)'),
  rule('POST', '/(github/repos|biz/import)'),
  rule('POST', '/webhooks/[^/]+/(secret|create)'),
  rule('POST', '/usage')
];

const refusals = {
  email: 'This connection can’t use email. Connect it again and allow Email.',
  run: 'This connection can’t run anything on your Mac. Connect it again and allow Run.'
};

/**
 * Whether this request may use `scope` (`email` or `run`): the owner's, with a credential that allows it. A caller can give up Run with
 * `X-PM-No-Run` (the Mac app's chat does, so nothing it reads can start an agent); a header can only take access away.
 */
export const may = (req, scope) => req.isOwner !== false && (!req.authScopes || req.authScopes.includes(scope)) && !(scope === 'run' && req.headers?.['x-pm-no-run']);

/** Whether a method and path have a rule at all (some rules then look at the body): the access test lists the routes that have none. */
export const ruled = (method, path) => [...rules, ...ownerRules].some((item) => item.methods.includes(method) && item.pattern.test(path));

const matches = (req) => (item) => item.methods.includes(req.method) && item.pattern.test(req.path) && item.when(req.body);

/** The id of pm's owner, or null before anyone can sign in. */
export async function ownerId(store) {
  const users = await store.listUsers();
  return users.length ? Math.min(...users.map((user) => Number(user.id))) : null;
}

export function createAccessMiddleware(store) {
  let owner = null;
  return async (req, res, next) => {
    // A credential with no person behind it (API_ACCESS_TOKEN) is the owner's own.
    if (req.authUserId) {
      owner ??= await ownerId(store);
      req.isOwner = Number(req.authUserId) === owner;
    }
    const needed = rules.find(matches(req));
    if (req.isOwner === false && (needed || ownerRules.some(matches(req)))) {
      return res.status(403).json({ error: 'Only the owner of pm can do this.', code: 'owner_only' });
    }
    if (!needed || may(req, needed.need)) return next();
    res.set('WWW-Authenticate', `Bearer error="insufficient_scope", scope="${needed.need}"`);
    return res.status(403).json({ error: refusals[needed.need], code: 'insufficient_scope' });
  };
}
