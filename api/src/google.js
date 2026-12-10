// Google: sign-in (one account per Google account, so several calendars of yours can be combined) and the Calendar API
// calls planning needs. Like the other connections, tokens are kept encrypted and renewed here.
const calendarApi = 'https://www.googleapis.com/calendar/v3';
const loopbackHosts = new Set(['localhost', '127.0.0.1']);

export const googleScopes = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/calendar'];
export const defaultGoogleRedirect = 'http://localhost:9102/connect/google/callback';

export const googleSettings = (env = process.env) => ({ redirectUri: env.GOOGLE_REDIRECT_URI || defaultGoogleRedirect });

/**
 * Where Google sends you back. Google only accepts loopback (http://localhost) and real domains such as your Tailscale
 * name or pm's own public address, not pm.loc, so: the address you are using if it is one of those, else pm's own on localhost. Every address you use
 * has to be listed in the Google Cloud console (docs/planning.md).
 */
export function googleRedirect(oauth, origin) {
  let url;
  try {
    url = origin ? new URL(origin) : null;
  } catch {
    url = null;
  }
  // pm's own public address (https://pm.example.com in the cloud) is always fine: it is the one to register with Google.
  const own = url && oauth.appUrl && url.protocol === 'https:' && !url.hostname.endsWith('.loc') && url.origin === new URL(oauth.appUrl).origin;
  const allowed = url && (own || (url.protocol === 'http:' && loopbackHosts.has(url.hostname)) || (url.protocol === 'https:' && url.hostname.endsWith('.ts.net')));
  return allowed ? `${url.origin}/connect/google/callback` : oauth.google.redirectUri;
}

export function googleAuthorizeUrl(oauth, { state, redirect }) {
  const query = new URLSearchParams({
    client_id: oauth.google.clientId, redirect_uri: redirect, response_type: 'code', scope: googleScopes.join(' '), state,
    // offline + consent: Google then always hands back a refresh token, so pm keeps working without you signing in again.
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true'
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
}

async function readJson(response, what) {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.error_description || body?.error?.message || (typeof body?.error === 'string' ? body.error : null) || `HTTP ${response.status}`;
    throw Object.assign(new Error(`${what}: ${message}`), { status: response.status });
  }
  return body;
}

const expiry = (seconds) => (seconds ? new Date(Date.now() + Number(seconds) * 1000).toISOString() : null);

async function tokenRequest(form, oauth, fetch, what) {
  return readJson(await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: oauth.google.clientId, client_secret: oauth.google.clientSecret, ...form }).toString(), signal: AbortSignal.timeout(20_000)
  }), what);
}

export async function completeGoogleSignIn(code, { oauth, redirect, fetch = globalThis.fetch }) {
  if (!code) throw new Error('Google did not send a sign-in code');
  const token = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirect }, oauth, fetch, 'Google sign-in');
  if (!token.refresh_token) throw new Error('Google did not give pm a refresh token. Remove pm under myaccount.google.com/permissions and connect again');
  const user = await readJson(await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(20_000) }), 'Google account');
  return {
    token: token.access_token, refreshToken: token.refresh_token, expiresAt: expiry(token.expires_in),
    account: { provider: 'google', external_id: String(user.sub), login: user.email || String(user.sub), name: user.name || user.email || null, avatar_url: user.picture || null, scopes: token.scope || null }
  };
}

/** A new access token. Google keeps the same refresh token, so only the access token changes. */
export async function refreshGoogleToken(refreshToken, { oauth, fetch = globalThis.fetch }) {
  const token = await tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, oauth, fetch, 'Google');
  return { token: token.access_token, refreshToken: token.refresh_token || null, expiresAt: expiry(token.expires_in) };
}

// ------------------------------------------------------------------------------------------------ the Calendar API

async function call(path, { token, method = 'GET', query, body, fetch = globalThis.fetch, what }) {
  const url = `${calendarApi}${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000)
  });
  if (response.status === 204 || (method === 'DELETE' && response.ok)) return null;
  return readJson(response, what);
}

/**
 * Whether a calendar counts as busy time unless you say otherwise: yours and ones you can edit, but not the holiday and
 * birthday calendars, and not ones you can only read (someone else's availability).
 */
export function defaultIncludeBusy(calendar) {
  if (/#holiday@|#contacts@|#weather@|#weeknum@/.test(calendar.id)) return false;
  return ['owner', 'writer'].includes(calendar.accessRole);
}

export async function listCalendarList(token, { fetch } = {}) {
  const found = [];
  let pageToken;
  do {
    const page = await call('/users/me/calendarList', { token, fetch, what: 'Google calendars', query: { maxResults: '250', minAccessRole: 'reader', ...(pageToken && { pageToken }) } });
    found.push(...(page.items || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return found.filter((calendar) => !calendar.deleted && !calendar.hidden).map((calendar) => ({
    google_id: calendar.id, name: calendar.summaryOverride || calendar.summary || calendar.id, color: calendar.backgroundColor || null,
    access_role: calendar.accessRole, is_primary: Boolean(calendar.primary), include_busy: defaultIncludeBusy(calendar)
  }));
}

const instantOf = (value) => (value?.dateTime ? Date.parse(value.dateTime) : value?.date ? Date.parse(`${value.date}T00:00:00Z`) : NaN);

/**
 * One calendar's events between two instants (ms), as pm uses them. An event is busy unless it is cancelled, marked
 * "free", one you declined, or an all-day note (holidays, birthdays), except out-of-office days. Events pm made itself
 * are marked `pm` and never count as busy, since a new plan replaces them.
 */
export function normalizeEvent(event, calendar) {
  if (event.status === 'cancelled') return null;
  const allDay = Boolean(event.start?.date);
  const start = instantOf(event.start);
  const end = instantOf(event.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  const me = (event.attendees || []).find((attendee) => attendee.self);
  const declined = me?.responseStatus === 'declined';
  const priv = event.extendedProperties?.private || {};
  const mine = priv.pm === '1';
  const busy = !mine && !declined && event.transparency !== 'transparent' && (!allDay || event.eventType === 'outOfOffice');
  // Marked "Free": it stays on the plan's calendar but is not booked time, so work can go over it.
  const free = !mine && !declined && event.transparency === 'transparent';
  return {
    id: event.id, ical_uid: event.iCalUID || event.id, title: event.summary || '(no title)', start, end, all_day: allDay, busy, free,
    calendar_id: calendar.google_id, calendar_name: calendar.name, color: calendar.color || null, pm: mine, pm_plan: priv.pm_plan ? Number(priv.pm_plan) : null, pm_block: priv.pm_block || null,
    declined, location: event.location || null
  };
}

export async function listEvents(token, calendar, { from, to, fetch }) {
  const events = [];
  let pageToken;
  for (let page = 0; page < 6; page += 1) {
    const result = await call(`/calendars/${encodeURIComponent(calendar.google_id)}/events`, {
      token, fetch, what: `Google calendar ${calendar.name}`,
      query: { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(pageToken && { pageToken }) }
    });
    events.push(...(result.items || []).map((event) => normalizeEvent(event, calendar)).filter(Boolean));
    pageToken = result.nextPageToken;
    if (!pageToken) break;
  }
  return events;
}


/** The body of an event for a plan block. The private properties are how pm finds its own events again. */
export function eventBody(block, { plan, timeZone, description, prefix = '' }) {
  return {
    summary: `${prefix}${block.title}`,
    description,
    start: { dateTime: new Date(block.start).toISOString(), timeZone },
    end: { dateTime: new Date(block.end).toISOString(), timeZone },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 5 }] },
    extendedProperties: { private: { pm: '1', pm_plan: String(plan.id), pm_block: String(block.id), pm_task: String(block.task_id) } }
  };
}

export const insertEvent = (token, calendarId, body, { fetch } = {}) => call(`/calendars/${encodeURIComponent(calendarId)}/events`, { token, fetch, method: 'POST', body, what: 'Google event' });
export const patchEvent = (token, calendarId, eventId, body, { fetch } = {}) => call(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { token, fetch, method: 'PATCH', body, what: 'Google event' });
export const removeEvent = (token, calendarId, eventId, { fetch } = {}) => call(`/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`, { token, fetch, method: 'DELETE', what: 'Google event' })
  .catch((error) => { if (![404, 410].includes(error.status)) throw error; });
