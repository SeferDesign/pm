// A read-only mode for the places pm reads from (and, for demo data, an offline mode): with SOURCES_READ_ONLY=1 the API can look at GitHub, ClickUp, Linear, Jira, Bitbucket,
// Gmail and Google Calendar (connected accounts, syncing, search, pictures) but cannot change anything there: no new task, status,
// comment, assignee, calendar event, webhook or archived email. pm's own database still works, so the app can be tried out for real.
//
// It is one guard on `fetch` rather than a check at each of the places that write, so a write added later is covered too (and one
// that is missed cannot slip through). The local stack turns it on by default (docker-compose.local.yml; SOURCES_READ_ONLY=0 in .env
// turns it off); the cloud never does.
import { HttpError } from './http-error.js';

// Where the sources live. A request to anything else (the API itself, the mail catcher, Apple's push service) is not guarded.
const sourceHosts = [
  /^(api\.)?github\.com$/, /(^|\.)githubusercontent\.com$/,
  /^api\.clickup\.com$/, /^api\.linear\.app$/, /^uploads\.linear\.app$/,
  /^(api\.)?bitbucket\.org$/, /\.atlassian\.net$/, /^api\.atlassian\.com$/,
  /\.googleapis\.com$/, /^accounts\.google\.com$/
];

// POSTs that only read: signing in to an account (which is how a real account gets connected) and refreshing its token.
const tokenEndpoints = new Set([
  'github.com/login/oauth/access_token', 'api.clickup.com/api/v2/oauth/token', 'api.linear.app/oauth/token', 'oauth2.googleapis.com/token'
]);
// GraphQL is a POST for a query and for a mutation alike; only a mutation changes anything.
const graphqlEndpoints = new Set(['api.github.com/graphql', 'api.linear.app/graphql']);

const readMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

const on = (value) => ['1', 'true'].includes(String(value || '').toLowerCase());

/** Whether DEMO_DATA asks for the made-up data (demo-data.js): nothing is read from the sources either, and nothing is sent. */
export const demoData = (env = process.env) => on(env.DEMO_DATA);

/** Whether SOURCES_READ_ONLY asks for it ("1" or "true"). Demo data implies it. */
export const readOnlySources = (env = process.env) => on(env.SOURCES_READ_ONLY) || demoData(env);

/**
 * Why this request must not go out, or null when it may: a change at a source (read-only), or, with `offline`, any request to a source at
 * all (demo data: nothing is read or sent, not even a sign-in).
 */
export function blockedRequest(input, init = {}, { offline = false } = {}) {
  const request = typeof input === 'string' || input instanceof URL ? null : input;
  const url = new URL(request ? request.url : String(input));
  const method = String(init.method || request?.method || 'GET').toUpperCase();
  if (!sourceHosts.some((pattern) => pattern.test(url.hostname))) return null;
  if (offline) return `${method} ${url.hostname}`;
  if (readMethods.has(method)) return null;
  const where = `${url.hostname}${url.pathname}`.replace(/\/$/, '');
  if (method === 'POST') {
    if (tokenEndpoints.has(where)) return null;
    const body = init.body ?? request?.body;
    if (graphqlEndpoints.has(where) && typeof body === 'string' && !/\bmutation\b/i.test(body)) return null;
  }
  return `${method} ${url.hostname}`;
}

/** `fetch` that keeps to the above. Everything else goes through to `real`. */
export function readOnlyFetch(real = globalThis.fetch, { offline = false } = {}) {
  const guarded = async (input, init) => {
    const blocked = blockedRequest(input, init, { offline });
    if (blocked) {
      throw new HttpError(403, offline
        ? `Demo data: this pm is not connected to GitHub, ClickUp, Linear or Google (${blocked}). Set DEMO_DATA=0 in .env to use real accounts.`
        : `Read-only environment: nothing was changed at the source (${blocked}). Set SOURCES_READ_ONLY=0 to allow it.`);
    }
    return real(input, init);
  };
  guarded.real = real;
  return guarded;
}

/** Puts the guard on the global `fetch` when asked to (and only once). Import this before the rest of the API (see server.js). */
export function installReadOnly(env = process.env) {
  if (!readOnlySources(env) || globalThis.fetch?.real) return false;
  const offline = demoData(env);
  globalThis.fetch = readOnlyFetch(globalThis.fetch, { offline });
  console.log(offline
    ? 'Demo data: this API makes no request to GitHub, ClickUp, Linear, Jira, Bitbucket or Google.'
    : 'Read-only: this API reads from GitHub, ClickUp, Linear, Jira, Bitbucket and Google but changes nothing there.');
  return true;
}
