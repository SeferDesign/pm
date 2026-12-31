// What the routes check and read from request bodies: validation helpers, shared constants and the error they throw.
import { normalizeAbbreviation } from '../abbreviation.js';
import { agentApps, clientStatuses, projectStatuses, researchApps } from '../db/store.js';
import { normalizeLinearTarget } from '../sources/linear.js';
import { normalizeClickupTarget } from '../sources/clickup.js';
import { normalizeJiraTarget } from '../sources/jira.js';
import { normalizeBitbucketRepo } from '../sources/bitbucket.js';
import { normalizeRepo } from '../sources/github.js';
import { slugify } from '../sources/markdown.js';
import { validOwner, validRepoName } from '../github-repos.js';
import { normalizeRhythm } from '../planning/rhythm.js';
import { retainerPeriods } from '../retainer.js';
import { HttpError, fail } from '../http-error.js';
import { dayOf } from '../timeline.js';
import { normalizeTaskKey } from '../native.js';

// Where ClickUp and Linear task links open: the desktop app (clickup:// or linear://) or the browser.
export const clickupLinkTargets = ['app', 'web'];
export const defaultClickupLinks = 'app';
export const defaultLinearLinks = 'app';
export const colorPattern = /^#[0-9a-f]{6}$/i;
// The agent checks in every few seconds while it waits; a minute of silence means it is not running.
export const agentOnlineSeconds = 60;

/** A pick as the web app sees it: the chosen path once there is one. */
export const presentPick = (launch) => ({ id: launch.id, status: launch.status, path: launch.status === 'done' ? launch.result_url : null, message: launch.message || null });

export { HttpError, fail };
export const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function clientInput(body, { creating }) {
  const input = {};
  if (body.name !== undefined) input.name = text(body.name) || fail(400, 'A client needs a name');
  if (body.slug !== undefined || creating) input.slug = slugify(body.slug || body.name) || fail(400, 'A client needs a name');
  if (body.abbreviation !== undefined) {
    input.abbreviation = text(body.abbreviation) === null ? null : normalizeAbbreviation(body.abbreviation) || fail(400, 'An abbreviation is two or three letters or digits');
  }
  if (body.color !== undefined) input.color = body.color ? (colorPattern.test(body.color) ? body.color : fail(400, 'Color must look like #3a7bd5')) : null;
  if (body.instructions !== undefined) input.instructions = text(body.instructions);
  if (body.status !== undefined) input.status = clientStatuses.includes(body.status) ? body.status : fail(400, `Status must be one of ${clientStatuses.join(', ')}`);
  if (body.clickup_workspace !== undefined) input.clickup_workspace = tieInput(body.clickup_workspace, 'clickup_workspace');
  if (body.biz_client_id !== undefined) input.biz_client_id = text(String(body.biz_client_id ?? ''));
  if (body.auto_pr !== undefined) input.auto_pr = body.auto_pr === true || body.auto_pr === 'true';
  if (body.rhythm !== undefined) input.rhythm = normalizeRhythm(body.rhythm);
  if (body.retainer_hours !== undefined) input.retainer_hours = retainerHoursInput(body.retainer_hours);
  if (body.retainer_period !== undefined) input.retainer_period = retainerPeriods.includes(body.retainer_period) ? body.retainer_period : fail(400, `retainer_period must be one of ${retainerPeriods.join(', ')}`);
  if (creating && !input.name) fail(400, 'A client needs a name');
  return input;
}

/** The hours a retainer covers a period: a number up to 2 decimals above 0 and at most 10,000, or null (empty) for none. */
export function retainerHoursInput(value) {
  if (value === null || value === '') return null;
  const hours = Number(value);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 10_000) fail(400, 'retainer_hours has to be a number of hours above 0 (empty for none)');
  return Math.round(hours * 100) / 100;
}

/** What a client is tied to at a source (a ClickUp workspace): { id, name, url } as the picker gives it, or empty to untie. */
export function tieInput(value, field) {
  if (value === null || value === '') return null;
  const id = value && typeof value === 'object' ? text(String(value.id ?? '')) : null;
  if (!id) fail(400, `${field} needs an id (pick one from your connected accounts)`);
  return { id, name: text(value.name) || null, url: text(value.url) || null };
}

export function targetsInput(value, normalize, label, expected) {
  const values = (Array.isArray(value) ? value : [value]).filter((item) => item !== null && item !== '');
  const targets = [];
  for (const item of values) {
    const target = normalize(item) || fail(400, `${label} "${typeof item === 'object' ? JSON.stringify(item) : item}" is not ${expected}`);
    if (!targets.some((known) => known.kind === target.kind && known.id === target.id)) targets.push(target);
  }
  return targets;
}

/** A list of folders: trimmed, without blanks or repeats. */
export function reposInput(values) {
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
export function newRepoInput(body, { fallbackName = null } = {}) {
  const name = text(body.name) || fallbackName || fail(400, 'A repository needs a name');
  if (!validRepoName(name)) fail(400, 'A repository name can use letters, numbers, dots, hyphens and underscores');
  const owner = text(body.owner);
  if (owner && !validOwner(owner)) fail(400, 'The owner must be a GitHub user or organization name');
  if (body.private !== undefined && typeof body.private !== 'boolean') fail(400, 'private must be true or false');
  return { name, owner, description: text(body.description), isPrivate: body.private ?? true };
}

export function projectInput(body, { creating }) {
  const input = {};
  if (body.name !== undefined) input.name = text(body.name) || fail(400, 'A project needs a name');
  if (body.slug !== undefined || creating) input.slug = slugify(body.slug || body.name) || fail(400, 'A project needs a name');
  // The front of the identifiers of the tasks made in pm (SDC-12): two to ten letters or digits, starting with a letter. Empty lets pm choose one from the name.
  if (body.task_key !== undefined) {
    input.task_key = text(body.task_key) === null ? null : normalizeTaskKey(body.task_key) || fail(400, 'A task key is two to ten letters or digits, starting with a letter (SDC)');
  }
  if (body.status !== undefined) input.status = projectStatuses.includes(body.status) ? body.status : fail(400, `Status must be one of ${projectStatuses.join(', ')}`);
  for (const field of ['description', 'base_branch', 'instructions', 'agent_provider', 'agent_model']) {
    if (body[field] !== undefined) input[field] = text(body[field]);
  }
  // The day the project is due (YYYY-MM-DD), or empty for none. A date a source reports is shown only while this is empty (timeline.js).
  if (body.target_date !== undefined) {
    input.target_date = body.target_date === null || text(body.target_date) === null ? null : dayOf(body.target_date) || fail(400, 'target_date must be a day, as YYYY-MM-DD');
  }
  // The app this project's coding agents start in; empty follows the account's choice in Settings.
  if (body.agent_app !== undefined) {
    input.agent_app = text(body.agent_app);
    if (input.agent_app && !agentApps.includes(input.agent_app)) fail(400, `agent_app must be one of ${agentApps.join(', ')}, or empty`);
  }
  // The same for its research agents.
  if (body.research_app !== undefined) {
    input.research_app = text(body.research_app);
    if (input.research_app && !researchApps.includes(input.research_app)) fail(400, `research_app must be one of ${researchApps.join(', ')}, or empty`);
  }
  // The project's folders on the Mac. `repos` replaces the whole list; `repo_path` (one folder, or "" for none) is the
  // short way to set a project that has just one.
  if (body.repos !== undefined) input.repos = reposInput(body.repos);
  else if (body.repo_path !== undefined) input.repos = reposInput(text(body.repo_path) ? [body.repo_path] : []);
  // Open a pull request when the work is done: true, false, or null / "client" to follow the client (the default).
  if (body.auto_pr !== undefined) {
    input.auto_pr = body.auto_pr === null || body.auto_pr === '' || body.auto_pr === 'client' ? null : body.auto_pr === true || body.auto_pr === 'true';
  }
  // Merge when the work is done (off unless turned on): after the pull request's checks pass, or straight into the default branch when none is opened.
  if (body.auto_merge !== undefined) input.auto_merge = body.auto_merge === true || body.auto_merge === 'true';
  // AI review of the agent's pull request (off unless turned on), and the provider and model that review (empty: T3's default).
  if (body.ai_review !== undefined) input.ai_review = body.ai_review === true || body.ai_review === 'true';
  for (const field of ['review_provider', 'review_model']) if (body[field] !== undefined) input[field] = text(body[field])?.slice(0, 64) || null;
  // Failing checks and review findings go back to the agent that wrote the pull request (auto-fix.js).
  if (body.auto_fix !== undefined) input.auto_fix = body.auto_fix === true || body.auto_fix === 'true';
  // Once the pull request is merged, move the task to In Review at its source (off unless turned on; only for a task that merges when done).
  if (body.review_on_merge !== undefined) input.review_on_merge = body.review_on_merge === true || body.review_on_merge === 'true';
  // Once the pull request is merged, mark the task done at its source (off unless turned on; only for a task that merges when done).
  if (body.finish_on_merge !== undefined) input.finish_on_merge = body.finish_on_merge === true || body.finish_on_merge === 'true';
  // On (the default): only what is assigned to the account that reads the project (on Bitbucket, also the pull requests it wrote).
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
  // Bitbucket repositories ("workspace/repo", or a link to one): `bitbucket_repos` replaces the whole list.
  if (body.bitbucket_repos !== undefined) {
    if (!Array.isArray(body.bitbucket_repos)) fail(400, 'bitbucket_repos must be a list of workspace/repo');
    input.bitbucket_repos = [];
    for (const value of body.bitbucket_repos.filter((item) => text(item))) {
      const repo = normalizeBitbucketRepo(value) || fail(400, 'Bitbucket repository must look like workspace/repo');
      if (!input.bitbucket_repos.includes(repo)) input.bitbucket_repos.push(repo);
    }
    if (input.bitbucket_repos.length > 20) fail(400, 'A project can follow at most 20 Bitbucket repositories');
  }
  if (creating && !input.name) fail(400, 'A project needs a name');
  return input;
}

/** A snooze's moment (`snooze_at`): an ISO 8601 time that is not in the past (a minute's grace) and within a year, as an ISO string; null when none was given. */
export function snoozeMoment(value) {
  if (value === undefined || value === null) return null;
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time)) fail(400, 'snooze_at must be a time like 2026-12-31T18:00:00Z');
  if (time < Date.now() - 60_000) fail(400, 'snooze_at is in the past');
  if (time > Date.now() + 400 * 86_400_000) fail(400, 'Snooze for a year at most');
  return new Date(time).toISOString();
}

/** Who a task waits on: text up to 255 characters, null (or blank) for nobody; `keep` when it was not given. */
export const holdNote = (value, keep) => {
  if (value === undefined) return keep ?? null;
  if (value !== null && typeof value !== 'string') fail(400, 'waiting_on must be text, or null for nobody');
  return (value ?? '').trim().slice(0, 255) || null;
};
/** The day to follow up (YYYY-MM-DD), null for none; `keep` when it was not given. */
export const followUp = (value, keep) => {
  if (value === undefined) return keep ?? null;
  if (value !== null && !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, 'follow_up_on must be a day like 2026-12-31, or null to clear it');
  return value;
};

/** A moment that has happened, as ISO 8601 (`waiting_since`, from an undo). */
export const pastMoment = (value) => {
  const time = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(time) || time > Date.now() + 60_000) fail(400, 'waiting_since must be a past time like 2026-12-01T12:00:00Z');
  return new Date(time).toISOString();
};

/** Refuses what `PATCH /tasks/:id` would refuse of a waiting mark's fields, for a caller that reports the change as one step of several. */
export function checkWaitingFields(body) {
  holdNote(body.waiting_on);
  followUp(body.follow_up_on);
  if (body.waiting_since) pastMoment(body.waiting_since);
}
