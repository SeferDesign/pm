// What a write credential alone may not do. `email` covers the person's Gmail; `run` covers whatever makes their Mac run something with
// a prompt, or decides where it runs. A browser session and API_ACCESS_TOKEN have no scopes and may do both.
// Email, connected accounts, shared settings and agents are also the owner's alone: the first user made (SEED_USER_EMAIL's).

const rule = (methods, pattern, need = null, when = () => true) => ({ methods: methods.split(' '), pattern: new RegExp(`^${pattern}/?$`, 'i'), need, when });
const has = (body, ...names) => names.some((name) => body?.[name] !== undefined);

const rules = [
  rule('GET HEAD POST PUT PATCH DELETE', '/email(/.*)?', 'email'),
  rule('POST', '/(launches|updates|picks)', 'run'),
  rule('PUT', '/tasks/[^/]+/schedule', 'run', (body) => Boolean(body?.agent)),
  rule('POST', '/tasks', 'run', (body) => Boolean(body?.schedule?.agent)),
  rule('PATCH', '/settings', 'run', (body) => has(body, 'pm_repo', 'design_tools')),
  rule('POST PATCH', '/projects(/[^/]+)?', 'run', (body) => has(body, 'repos', 'repo_path'))
];

const ownerRules = [
  rule('PATCH', '/settings'),
  rule('POST PUT PATCH DELETE', '/accounts(/.*)?'),
  rule('GET HEAD', '/accounts/[^/]+/(repos|owners|locations|workspaces)'),
  rule('POST', '/(github/repos|biz/import)'),
  rule('POST', '/webhooks/[^/]+/(secret|create)'),
  rule('POST', '/launches/claim'),
  rule('POST', '/launches/[^/]+/(progress|finish)'),
  rule('POST', '/(threads/(adopt|report)|usage)'),
  rule('PUT', '/agent/skills')
];

const refusals = {
  email: 'This connection can’t use email. Connect it again and allow Email.',
  run: 'This connection can’t run anything on your Mac. Connect it again and allow Run.'
};

/** Whether this request may use `scope` (`email` or `run`): the owner's, with a credential that allows it. */
export const may = (req, scope) => req.isOwner !== false && (!req.authScopes || req.authScopes.includes(scope));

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
