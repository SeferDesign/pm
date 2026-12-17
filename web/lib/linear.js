// The addresses of the add forms, started with what Linear already has: a Linear project becomes a pm project that
// follows it, a Linear initiative becomes a pm client tied to it.

/** `/projects/new` for a Linear project: named like it, following it, read by the account that sees it, and in the client its initiative is tied to. */
export function newProjectHref(project) {
  const params = new URLSearchParams({ name: project.name, linear_project: project.slug_id, linear_name: project.name });
  if (project.url) params.set('linear_url', project.url);
  if (project.account_id) params.set('linear_account', String(project.account_id));
  if (project.suggested_client) params.set('client', project.suggested_client.slug);
  return `/projects/new?${params}`;
}

/** `/clients/new` for a Linear initiative: named like it, and tied to it. */
export function newClientHref(initiative) {
  const params = new URLSearchParams({ name: initiative.name, linear_initiative: initiative.id });
  if (initiative.url) params.set('linear_url', initiative.url);
  return `/clients/new?${params}`;
}

/** The form's starting values from the address's query: `{ name, linear_targets, linear_account_id }` for a project, null without a Linear project in it. */
export function projectSeed(query) {
  if (!query.linear_project) return null;
  return {
    name: query.name || query.linear_name || '',
    linear_targets: [{ kind: 'project', id: query.linear_project, name: query.linear_name || query.name || null, url: query.linear_url || null }],
    linear_account_id: query.linear_account || ''
  };
}

/** The form's starting values for a client tied to an initiative, null without one in the query. */
export function clientSeed(query) {
  if (!query.linear_initiative) return null;
  return { id: query.linear_initiative, name: query.name || null, url: query.linear_url || null };
}

/** "free" as "Free", "business" as "Business". */
export const planName = (plan) => (plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : 'Unknown');

/**
 * How full a workspace's issue limit is: `{ percent, level, left }`, null when its plan has no limit. `level` is "ok", "near"
 * (90% or more) or "full". The Mac and iPhone apps work it out the same way.
 */
export function issueUsage(workspace) {
  if (!workspace.issue_limit) return null;
  const used = workspace.issue_count ?? 0;
  const percent = Math.min(100, Math.round((used / workspace.issue_limit) * 100));
  const left = Math.max(0, workspace.issue_limit - used);
  return { percent, left, level: used >= workspace.issue_limit ? 'full' : used >= workspace.issue_limit * 0.9 ? 'near' : 'ok' };
}
