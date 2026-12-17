import { tooMany } from './limits.js';
import { linearProgress } from './progress.js';

// Linear: the open issues of the teams and projects a pm project follows, read through Linear's GraphQL API. Changes
// (start, done) live in writes.js.
const endpoint = 'https://api.linear.app/graphql';

/** OAuth tokens go after "Bearer"; personal API keys (lin_api_...) go on their own. */
export const linearAuthorization = (token) => (String(token).startsWith('lin_api_') ? token : `Bearer ${token}`);

export const linearKinds = ['team', 'project'];

/** A color Linear gave ("#bec2c8") as lowercase "#rrggbb", or null when there is none (or it is not one). */
export const linearColor = (value) => (/^#[0-9a-f]{6}$/i.test(String(value ?? '')) ? String(value).toLowerCase() : null);

/**
 * A team or project to follow: "team:ENG", "project:<slug id>", a bare team key ("ENG"), or a Linear URL
 * (".../team/ENG/...", ".../project/website-redesign-8f3a2b1c4d5e/..."). Teams are known by key, projects by the
 * short id at the end of their URL slug. Returns { kind, id } or null.
 */
export function normalizeLinearTarget(value) {
  if (!value) return null;
  if (typeof value === 'object') {
    if (!linearKinds.includes(value.kind) || !value.id) return null;
    return { kind: value.kind, id: value.kind === 'team' ? String(value.id).toUpperCase() : String(value.id) };
  }
  const text = String(value).trim();
  const prefixed = text.match(/^(team|project):\s*([A-Za-z0-9-]+)$/i);
  if (prefixed) return normalizeLinearTarget({ kind: prefixed[1].toLowerCase(), id: prefixed[2] });
  const team = text.match(/linear\.app\/[^/]+\/team\/([A-Za-z0-9]+)/i);
  if (team) return { kind: 'team', id: team[1].toUpperCase() };
  const project = text.match(/linear\.app\/[^/]+\/project\/(?:[^/?#]*-)?([a-f0-9]{8,})(?:[/?#]|$)/i);
  if (project) return { kind: 'project', id: project[1] };
  if (/^[A-Za-z][A-Za-z0-9]{0,9}$/.test(text)) return { kind: 'team', id: text.toUpperCase() };
  return null;
}

/** One GraphQL request. Authentication and permission errors carry 401/403, so the next account gets a turn. */
export async function linearQuery(query, variables, { token, fetch = globalThis.fetch, what = 'Linear' }) {
  if (!token) throw new Error('No Linear token is set (LINEAR_API_KEY)');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: linearAuthorization(token) },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000)
  });
  const body = await response.json().catch(() => null);
  const error = body?.errors?.[0];
  if (!response.ok || error) {
    const code = error?.extensions?.code;
    const status = code === 'AUTHENTICATION_ERROR' ? 401 : code === 'FORBIDDEN' ? 403 : response.ok ? 400 : response.status;
    throw Object.assign(new Error(`${what}: ${error?.message || `HTTP ${response.status}`}`), { status });
  }
  return body.data;
}

const dayOf = (value) => (value ? new Date(value).toLocaleDateString('en-CA', { timeZone: process.env.TZ || undefined }) : null);

function linearComment(issue) {
  const last = issue.comments?.nodes?.[0];
  const who = last?.user || last?.botActor;
  return {
    comment_count: null,
    last_comment_at: last?.createdAt || null,
    last_comment_by: who ? who.displayName || who.name || null : null,
    comment_author_id: last?.user?.id || null
  };
}

export function mapIssue(issue) {
  const type = issue.state?.type;
  return {
    external_id: issue.identifier,
    kind: 'issue',
    title: issue.title,
    body: issue.description || null,
    status: issue.state?.name || 'open',
    state: type === 'completed' || type === 'canceled' ? 'done' : type === 'started' ? 'active' : 'open',
    url: issue.url,
    labels: (issue.labels?.nodes || []).map((label) => label.name),
    assignees: issue.assignee ? [issue.assignee.displayName || issue.assignee.name].filter(Boolean) : [],
    priority: issue.priority ? issue.priorityLabel : null,
    due_date: issue.dueDate || null,
    // Linear issues have no planned start date; when one moved into a started state is the closest thing.
    start_date: dayOf(issue.startedAt),
    source_created_at: issue.createdAt || null,
    source_updated_at: issue.updatedAt || null,
    section: issue.project?.name || issue.team?.name || null,
    parent_external_id: issue.parent?.identifier || null,
    parent_title: issue.parent?.title || null,
    author: issue.creator ? issue.creator.displayName || issue.creator.name || null : null,
    // Sub-issues done of all, when they all fit in one read.
    ...linearProgress(issue),
    // The newest comment (Linear does not count them in this query).
    ...linearComment(issue),
    // Made by a recurring template: Linear opens the next one when this one is done or due.
    recurring: Boolean(issue.recurringIssueTemplate),
    recurring_label: issue.recurringIssueTemplate?.name || null,
    // What it waits on: the issues that block it and are still open.
    blocked_by: (issue.inverseRelations?.nodes || [])
      .filter((relation) => relation.type === 'blocks' && relation.issue && !['completed', 'canceled'].includes(relation.issue.state?.type))
      .map((relation) => ({ id: relation.issue.identifier, title: relation.issue.title }))
  };
}

export const issueFields = `id identifier title description url priority priorityLabel dueDate createdAt updatedAt startedAt
  state { name type } labels { nodes { name } } assignee { name displayName } team { key name } project { name }
  parent { identifier title } children(first: 10) { nodes { state { type } } pageInfo { hasNextPage } } recurringIssueTemplate { name } creator { name displayName }
  comments(last: 1) { nodes { createdAt user { id name displayName } botActor { name } } }
  inverseRelations(first: 10) { nodes { type issue { identifier title state { type } } } }`;

/** A filter for the open issues of these teams and projects, optionally only those assigned to one user. */
export function issueFilter(targets, { assignee = null } = {}) {
  const teams = targets.filter((target) => target.kind === 'team').map((target) => target.id);
  const projects = targets.filter((target) => target.kind === 'project').map((target) => target.id);
  const where = [];
  if (teams.length) where.push({ team: { key: { in: teams } } });
  if (projects.length) where.push({ project: { slugId: { in: projects } } });
  return {
    state: { type: { nin: ['completed', 'canceled'] } },
    ...(where.length === 1 ? where[0] : { or: where }),
    ...(assignee && { assignee: { id: { eq: assignee } } })
  };
}

/**
 * What Linear says about a project's dates (SDC-231), as marks on its timeline: a Linear project's target date (`target`) and the end of
 * each followed team's current cycle (a `milestone`). Nothing for a team with no cycle running or a project with no target date.
 */
export function linearTimeline({ teams, projects }) {
  const day = (value) => (value ? String(value).slice(0, 10) : null);
  return [
    ...projects.nodes.filter((project) => day(project.targetDate)).map((project) => ({ kind: 'target', name: project.name, due_date: day(project.targetDate), url: project.url || null })),
    ...teams.nodes.filter((team) => day(team.activeCycle?.endsAt)).map((team) => ({
      kind: 'milestone', name: `${team.activeCycle.name || `Cycle ${team.activeCycle.number}`} ends`, due_date: day(team.activeCycle.endsAt), url: null
    }))
  ];
}

/**
 * The open issues behind a project's Linear teams and projects, each once, with the targets' current names. With
 * `assignedToMe`, only those assigned to whoever the token belongs to. A team or
 * project this token can't see is an error (status 404), so another connected account gets a turn.
 */
export async function fetchLinearIssues(targets, { token, fetch = globalThis.fetch, assignedToMe = false, maxPages = 10 }) {
  const teamKeys = targets.filter((target) => target.kind === 'team').map((target) => target.id);
  const projectIds = targets.filter((target) => target.kind === 'project').map((target) => target.id);
  const found = await linearQuery(`query($teams: [String!], $projects: [String!]) {
      viewer { id organization { urlKey } }
      teams(filter: { key: { in: $teams } }) { nodes { key name activeCycle { number name endsAt } } }
      projects(filter: { slugId: { in: $projects } }) { nodes { slugId name url targetDate } }
    }`, { teams: teamKeys, projects: projectIds }, { token, fetch, what: 'Linear' });
  const workspace = found.viewer.organization?.urlKey;
  const names = new Map([
    ...found.teams.nodes.map((team) => [`team:${team.key}`, team.name]),
    ...found.projects.nodes.map((project) => [`project:${project.slugId}`, project.name])
  ]);
  const urls = new Map([
    ...found.teams.nodes.map((team) => [`team:${team.key}`, workspace ? `https://linear.app/${workspace}/team/${team.key}/active` : null]),
    ...found.projects.nodes.map((project) => [`project:${project.slugId}`, project.url || null])
  ]);
  const missing = targets.filter((target) => !names.has(`${target.kind}:${target.id}`));
  if (missing.length) {
    throw Object.assign(new Error(`Linear: can't see ${missing.map((target) => `${target.kind} ${target.id}`).join(', ')}`), { status: 404 });
  }
  const issues = new Map();
  let after = null;
  let complete = false;
  for (let page = 0; page < maxPages; page += 1) {
    const data = await linearQuery(`query($filter: IssueFilter, $after: String) {
        issues(filter: $filter, first: 100, after: $after) { nodes { ${issueFields} } pageInfo { hasNextPage endCursor } }
      }`, { filter: issueFilter(targets, { assignee: assignedToMe ? found.viewer.id : null }), after }, { token, fetch, what: 'Linear issues' });
    for (const issue of data.issues.nodes) issues.set(issue.id, mapIssue(issue));
    if (!data.issues.pageInfo.hasNextPage) { complete = true; break; }
    after = data.issues.pageInfo.endCursor;
  }
  if (!complete) throw tooMany('Linear', maxPages * 100);
  return {
    targets: targets.map((target) => ({ kind: target.kind, id: target.id, name: names.get(`${target.kind}:${target.id}`) || null, url: urls.get(`${target.kind}:${target.id}`) || null })),
    tasks: [...issues.values()],
    timeline: linearTimeline(found)
  };
}
