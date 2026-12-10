// Live updates. GitHub, Linear, ClickUp and Jira tell pm when something changes (a webhook), and pm then reads just that source's
// projects again, a few seconds later. This is the primary way tasks stay current; the timed sync is the backup for sources
// that cannot send webhooks (or whose webhook broke), and runs less often once one is working.
//
// A webhook is only believed when it is signed with a secret pm knows. The secrets are kept encrypted in the settings, per
// source (ClickUp makes one per workspace, so a source can have several).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { decryptToken, encryptToken } from './accounts.js';
import { listClickupWorkspaces } from './directory.js';
import { clickupAuthorization } from './sources/clickup.js';

export const webhookSources = ['github', 'clickup', 'linear', 'jira'];
// A source that sent a webhook within this long counts as live: its timed sync backs off to the fallback interval.
export const liveWindowMs = 7 * 24 * 3_600_000;
const maxSecrets = 20;

/** Whether a source has sent a webhook lately, so its timed sync can back off. */
export async function isLive(store, source, now = Date.now()) {
  const seenAt = await store.getSetting(`webhook_seen_at_${source}`);
  return Boolean(seenAt) && now - Date.parse(seenAt) < liveWindowMs;
}

const hex = (secret, body) => createHmac('sha256', secret).update(body).digest('hex');

function sameHex(candidate, expected) {
  const left = Buffer.from(String(candidate || ''));
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Whether a webhook's signature is one of the secrets' (each source signs the raw body with HMAC-SHA256, in its own header). */
export function verifySignature(source, { raw, headers, body }, secrets) {
  if (!raw || !secrets.length) return false;
  if (source === 'github') {
    const sent = String(headers['x-hub-signature-256'] || '').replace(/^sha256=/, '');
    return secrets.some((secret) => sameHex(sent, hex(secret, raw)));
  }
  if (source === 'linear') {
    // Linear also stamps each delivery; an old one is a replay.
    const stamp = Number(body?.webhookTimestamp);
    if (Number.isFinite(stamp) && Math.abs(Date.now() - stamp) > 5 * 60_000) return false;
    return secrets.some((secret) => sameHex(headers['linear-signature'], hex(secret, raw)));
  }
  if (source === 'clickup') return secrets.some((secret) => sameHex(headers['x-signature'], hex(secret, raw)));
  // Jira's admin webhooks sign with the secret you give them, as "sha256=<hex>" in X-Hub-Signature.
  if (source === 'jira') return secrets.some((secret) => sameHex(String(headers['x-hub-signature'] || '').replace(/^sha256=/, ''), hex(secret, raw)));
  return false;
}

// The events worth reading again for: what changes a task, its pull request, or the checks on that pull request.
const githubEvents = new Set(['issues', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'check_run', 'check_suite', 'status', 'issue_comment']);

/**
 * What a verified webhook means for the sync: null to ignore it, otherwise `{ projectIds }` (an array of project ids, or null for
 * every project that reads from the source).
 */
export function affectedProjects(source, { headers, body }, projects) {
  if (source === 'github') {
    const event = headers['x-github-event'];
    if (!githubEvents.has(event)) return null;
    const repo = String(body?.repository?.full_name || '').toLowerCase();
    const found = projects.filter((project) => project.github_repo && project.github_repo.toLowerCase() === repo).map((project) => project.id);
    return found.length ? { projectIds: found } : null;
  }
  if (source === 'linear') return ['Issue', 'IssueLabel', 'Comment', 'Project'].includes(body?.type) ? { projectIds: null } : null;
  if (source === 'clickup') return /^task/.test(String(body?.event || '')) ? { projectIds: null } : null;
  if (source === 'jira') return /^(jira:issue_|comment_|issue_)/.test(String(body?.webhookEvent || '')) ? { projectIds: null } : null;
  return null;
}

/**
 * The webhook machinery for one running API: it answers webhooks, keeps their secrets and when each source was last heard from,
 * and turns events into refreshes. `sync({ sources, projectIds })` is how a refresh is made.
 */
export function createWebhooks({ store, settings = {}, sync, fetch = globalThis.fetch, publicApiUrl = process.env.PUBLIC_API_URL, debounceMs = 2000, log = console }) {
  const pending = new Map();
  let chain = Promise.resolve();

  async function secretsOf(source) {
    const sealed = await store.getSetting(`webhook_secrets_${source}`);
    if (!sealed || !settings.tokenKey) return [];
    try {
      return JSON.parse(decryptToken(sealed, settings.tokenKey));
    } catch {
      return [];
    }
  }

  async function saveSecrets(source, secrets) {
    if (!settings.tokenKey) throw Object.assign(new Error('Webhooks need TOKEN_ENCRYPTION_KEY to keep their secrets'), { status: 409 });
    await store.setSetting(`webhook_secrets_${source}`, encryptToken(JSON.stringify(secrets.slice(-maxSecrets)), settings.tokenKey));
  }

  /** Makes a signing secret for a source (or keeps the one given, for a source that makes its own, like Linear) and returns it once. */
  async function setSecret(source, secret = null) {
    const chosen = secret ? String(secret).trim() : randomBytes(24).toString('base64url');
    if (chosen.length < 8) throw Object.assign(new Error('A signing secret needs at least 8 characters'), { status: 400 });
    await saveSecrets(source, [chosen]);
    return chosen;
  }

  const urlFor = (source, origin) => `${(publicApiUrl || origin || '').replace(/\/+$/, '')}/v1/webhooks/${source}`;

  /** For each source: where to send webhooks, whether a secret is set, and when one last arrived. */
  async function status({ origin = null, now = Date.now() } = {}) {
    return Promise.all(webhookSources.map(async (source) => {
      const seenAt = await store.getSetting(`webhook_seen_at_${source}`);
      const secrets = await secretsOf(source);
      const age = seenAt ? now - Date.parse(seenAt) : null;
      return {
        source, url: urlFor(source, origin), secret_set: secrets.length > 0, secrets: secrets.length,
        seen_at: seenAt || null, count: Number((await store.getSetting(`webhook_count_${source}`)) || 0),
        live: age !== null && age < liveWindowMs
      };
    }));
  }

  function schedule(source, projectIds) {
    const entry = pending.get(source) || { ids: new Set(), all: false, timer: null };
    if (projectIds === null) entry.all = true;
    else projectIds.forEach((id) => entry.ids.add(id));
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      pending.delete(source);
      // One refresh after another, so an event that arrives mid-sync is read after it, not lost to it.
      chain = chain.then(() => sync({ sources: [source], projectIds: entry.all ? null : [...entry.ids] }))
        .catch((error) => log.error?.(`webhook refresh of ${source} failed: ${error.message}`));
    }, debounceMs);
    entry.timer.unref?.();
    pending.set(source, entry);
  }

  /** Answers one webhook: { status, body }. `req` carries the raw body, the headers and the parsed body. */
  async function receive(source, { raw, headers, body }) {
    if (!webhookSources.includes(source)) return { status: 404, body: { error: 'Unknown source' } };
    const secrets = await secretsOf(source);
    if (!verifySignature(source, { raw, headers, body }, secrets)) return { status: 401, body: { error: 'The signature does not match a secret pm knows' } };
    await store.setSetting(`webhook_seen_at_${source}`, new Date().toISOString());
    await store.setSetting(`webhook_count_${source}`, String(Number((await store.getSetting(`webhook_count_${source}`)) || 0) + 1));
    const affected = affectedProjects(source, { headers, body }, await store.projectsWithRemoteSources());
    if (affected) schedule(source, affected.projectIds);
    return { status: 202, body: { ok: true, refreshing: Boolean(affected) } };
  }

  /**
   * ClickUp has no screen for webhooks, only an API, so pm makes them: one per workspace each connected ClickUp account can see,
   * each with its own secret. Returns what was made, and what could not be.
   */
  async function createClickupWebhooks({ credentials, endpoint }) {
    const found = await listClickupWorkspaces(credentials.clickup, { fetch, refresh: true });
    const made = [];
    const problems = [...found.problems];
    const secrets = [];
    for (const workspace of found.workspaces) {
      for (const credential of credentials.clickup.filter((item) => item.token)) {
        const response = await fetch(`https://api.clickup.com/api/v2/team/${workspace.id}/webhook`, {
          method: 'POST',
          headers: { Authorization: clickupAuthorization(credential.token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint, events: ['taskCreated', 'taskUpdated', 'taskDeleted', 'taskStatusUpdated', 'taskAssigneeUpdated', 'taskDueDateUpdated', 'taskMoved', 'taskCommentPosted'] }),
          signal: AbortSignal.timeout(20_000)
        }).catch((error) => ({ ok: false, status: 0, json: async () => ({ err: error.message }) }));
        const data = await response.json().catch(() => ({}));
        if (response.ok && data.webhook?.secret) {
          secrets.push(data.webhook.secret);
          made.push(workspace.name);
          break;
        }
        problems.push(`${workspace.name}: ${data.err || `HTTP ${response.status}`}`);
      }
    }
    if (secrets.length) await saveSecrets('clickup', [...(await secretsOf('clickup')), ...secrets]);
    return { made, problems };
  }

  return { receive, status, setSecret, createClickupWebhooks, urlFor, secretsOf };
}
