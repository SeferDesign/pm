// A read-only mode for the places pm reads from: with SOURCES_READ_ONLY=1 the API can look at GitHub, ClickUp, Linear, Jira, Bitbucket,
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

/** Whether SOURCES_READ_ONLY asks for it ("1" or "true"). */
export const readOnlySources = (env = process.env) => ['1', 'true'].includes(String(env.SOURCES_READ_ONLY || '').toLowerCase());

/** Why this request would change something at a source, or null when it only reads (or is not for a source). */
export function sourceWrite(input, init = {}) {
  const request = typeof input === 'string' || input instanceof URL ? null : input;
  const url = new URL(request ? request.url : String(input));
  const method = String(init.method || request?.method || 'GET').toUpperCase();
  if (readMethods.has(method) || !sourceHosts.some((pattern) => pattern.test(url.hostname))) return null;
  const where = `${url.hostname}${url.pathname}`.replace(/\/$/, '');
  if (method === 'POST') {
    if (tokenEndpoints.has(where)) return null;
    const body = init.body ?? request?.body;
    if (graphqlEndpoints.has(where) && typeof body === 'string' && !/\bmutation\b/i.test(body)) return null;
  }
  return `${method} ${url.hostname}`;
}

/** `fetch` that refuses to change a source (see above). Everything else goes through to `real`. */
export function readOnlyFetch(real = globalThis.fetch) {
  const guarded = async (input, init) => {
    const write = sourceWrite(input, init);
    if (write) throw new HttpError(403, `Read-only environment: nothing was changed at the source (${write}). Set SOURCES_READ_ONLY=0 to allow it.`);
    return real(input, init);
  };
  guarded.real = real;
  return guarded;
}

/** Puts the guard on the global `fetch` when asked to (and only once). Import this before the rest of the API (see server.js). */
export function installReadOnly(env = process.env) {
  if (!readOnlySources(env) || globalThis.fetch?.real) return false;
  globalThis.fetch = readOnlyFetch(globalThis.fetch);
  console.log('Read-only: this API reads from GitHub, ClickUp, Linear, Jira, Bitbucket and Google but changes nothing there.');
  return true;
}
