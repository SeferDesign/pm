// Google: sign-in (one account per Google account, so several calendars of yours can be combined) and the Calendar API
// calls planning needs. Like the other connections, tokens are kept encrypted and renewed here.
const calendarApi = 'https://www.googleapis.com/calendar/v3';
const peopleApi = 'https://people.googleapis.com/v1';
const loopbackHosts = new Set(['localhost', '127.0.0.1']);

// gmail.modify is for email on Needs Me (gmail.js): read, archive and reply, never delete. contacts.readonly is for a birthday's Message button
// (`findContactPhone`): it reads the person's phone number, and nothing else of your contacts is kept or changed.
export const contactsScope = 'https://www.googleapis.com/auth/contacts.readonly';
export const googleScopes = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/calendar', 'https://www.googleapis.com/auth/gmail.modify', contactsScope];

/** Whether an account's granted scopes (as Google reported them when it was connected) include reading contacts. */
export const hasContactsScope = (scopes) => String(scopes || '').split(/\s+/).includes(contactsScope);
export const defaultGoogleRedirect = 'http://localhost:9102/connect/google/callback';

export const googleSettings = (env = process.env) => ({ redirectUri: env.GOOGLE_REDIRECT_URI || defaultGoogleRedirect });

/**
 * Where Google sends you back. Google only accepts loopback (http://localhost) and real domains such as your Tailscale
 * name or pm's own public address, not pm.localhost, so: the address you are using if it is one of those, else pm's own on localhost. Every address you use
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
  const own = url && oauth.appUrl && url.protocol === 'https:' && !/\.(loc|localhost)$/.test(url.hostname) && url.origin === new URL(oauth.appUrl).origin;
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

// The video services a meeting link can point at, by host (a subdomain counts: us02web.zoom.us is Zoom).
const videoServices = [
  ['Google Meet', /^meet\.google\.com$/],
  ['Zoom', /(^|\.)zoom\.us$|(^|\.)zoom\.com$|(^|\.)zoomgov\.com$/],
  ['Microsoft Teams', /^teams\.microsoft\.com$|^teams\.live\.com$|^teams\.cloud\.microsoft$/],
  ['Webex', /(^|\.)webex\.com$/],
  ['GoTo Meeting', /(^|\.)gotomeet\.me$|(^|\.)gotomeeting\.com$|^global\.gotomeeting\.com$/],
  ['Whereby', /(^|\.)whereby\.com$/],
  ['Jitsi', /^meet\.jit\.si$/],
  ['BlueJeans', /(^|\.)bluejeans\.com$/],
  ['Amazon Chime', /(^|\.)chime\.aws$/],
  ['Slack huddle', /^app\.slack\.com$/]
];

const serviceOf = (url) => {
  try {
    const { protocol, hostname, pathname } = new URL(url);
    if (!/^https?:$/.test(protocol)) return null;
    const found = videoServices.find(([, pattern]) => pattern.test(hostname));
    // Slack's app host serves everything; only a huddle is a call.
    if (found?.[0] === 'Slack huddle' && !pathname.includes('/huddle/')) return null;
    return found ? found[0] : null;
  } catch {
    return null;
  }
};

/**
 * The video call an event is for, as `{ url, provider }`, or null. Google says so itself for a Meet (`hangoutLink`) or any
 * conference it knows (`conferenceData`); otherwise the link is somewhere in the location or the description, as Zoom
 * and Teams invitations leave it.
 */
export function videoCallOf(event) {
  const entry = (event.conferenceData?.entryPoints || []).find((point) => point.entryPointType === 'video' && point.uri);
  if (entry) return { url: entry.uri, provider: event.conferenceData.conferenceSolution?.name || serviceOf(entry.uri) || 'Video call' };
  if (event.hangoutLink) return { url: event.hangoutLink, provider: 'Google Meet' };
  for (const text of [event.location, event.description]) {
    for (const match of String(text || '').replaceAll('&amp;', '&').matchAll(/https?:\/\/[^\s<>"'\\)]+/g)) {
      const url = match[0].replace(/[.,;:!?]+$/, '');
      const provider = serviceOf(url);
      if (provider) return { url, provider };
    }
  }
  return null;
}

/** An event's description as plain text (Google keeps some as HTML), shortened. */
const plainText = (text, max = 800) => String(text || '')
  .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, max);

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
    declined, location: event.location || null,
    // Timed out of office is a day off only when it covers the working hours, which daysOff works out.
    out_of_office: !declined && event.eventType === 'outOfOffice',
    // A day off: a public holiday on one of Google's holiday calendars (not an observance, which nobody takes off), or an all-day out of office.
    day_off: allDay && !declined && (event.eventType === 'outOfOffice' || (/#holiday@/.test(calendar.google_id) && !/^\s*observance/i.test(event.description || ''))),
    // On Google's own Birthdays calendar: whose birthday it is, as a contact ("people/c123"), which is how the Message button finds their number.
    birthday_contact: event.eventType === 'birthday' && /^people\/[\w-]+$/.test(event.birthdayProperties?.contact || '') ? event.birthdayProperties.contact : null,
    // For finding the meetings to record (GET /calendar/meetings): the video call, who is on it, and what the invitation says.
    video: videoCallOf(event),
    attendees: (event.attendees || []).filter((attendee) => !attendee.self && !attendee.resource && attendee.email).slice(0, 20).map((attendee) => ({ email: attendee.email, name: attendee.displayName || null })),
    description: plainText(event.description) || null
  };
}

// Only what pm reads of an event (see `normalizeEvent` and `videoCallOf`): Google sends a good deal more, and the answer is smaller and quicker without it.
const eventFields = 'nextPageToken,items(id,iCalUID,status,summary,start,end,transparency,eventType,birthdayProperties/contact,location,description,hangoutLink,attendees(self,resource,responseStatus,email,displayName),extendedProperties/private,conferenceData(entryPoints(entryPointType,uri),conferenceSolution/name))';

export async function listEvents(token, calendar, { from, to, fetch }) {
  const events = [];
  let pageToken;
  let fields = eventFields;
  for (let page = 0; page < 6; page += 1) {
    const ask = () => call(`/calendars/${encodeURIComponent(calendar.google_id)}/events`, {
      token, fetch, what: `Google calendar ${calendar.name}`,
      query: { timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(fields && { fields }), ...(pageToken && { pageToken }) }
    });
    // Should Google refuse the field list, read everything instead of nothing.
    const result = await ask().catch((error) => {
      if (!fields || error.status !== 400) throw error;
      fields = null;
      return ask();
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

// ------------------------------------------------------------------------------------------------ the People API

/** The number to message from a contact's `phoneNumbers`: a mobile one first, else the first; in international form when Google has it. */
export function messageNumber(phoneNumbers) {
  const numbers = (phoneNumbers || []).filter((item) => item.value || item.canonicalForm);
  const best = numbers.find((item) => /mobile|cell/i.test(`${item.type || ''} ${item.formattedType || ''}`)) || numbers[0];
  return best ? String(best.canonicalForm || best.value).replace(/[^\d+]/g, '') || null : null;
}

async function people(path, { token, query, fetch = globalThis.fetch }) {
  const response = await fetch(`${peopleApi}${path}?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  const answer = await response.json().catch(() => null);
  if (!response.ok) {
    // A token without the contacts scope, or a project that has not turned the People API on.
    const hint = response.status === 403 ? ' (reconnect Google to include contacts, and turn the People API on in the Google Cloud project)' : '';
    throw Object.assign(new Error(`Google contacts: ${answer?.error?.message || `HTTP ${response.status}`}${hint}`), { status: response.status });
  }
  return answer;
}

/**
 * The phone number of the person a birthday is for, or null. A birthday on Google's Birthdays calendar names its contact
 * (`contact`, "people/c123"), which is read directly; without one, or when that contact has no number, the contacts are searched
 * for `name` and the one whose name is the same (or the only match) is used.
 */
export async function findContactPhone(token, { contact, name, fetch } = {}) {
  if (contact && /^people\/[\w-]+$/.test(contact)) {
    const found = await people(`/${contact}`, { token, fetch, query: { personFields: 'names,phoneNumbers' } }).catch((error) => { if (error.status === 404) return null; throw error; });
    const phone = messageNumber(found?.phoneNumbers);
    if (phone) return phone;
  }
  if (!name) return null;
  // The first search after a while only warms Google's cache of your contacts, so it is asked once without a query.
  await people('/people:searchContacts', { token, fetch, query: { query: '', readMask: 'names' } }).catch(() => {});
  const found = await people('/people:searchContacts', { token, fetch, query: { query: name, readMask: 'names,phoneNumbers', pageSize: '5' } });
  const people_ = (found.results || []).map((result) => result.person).filter(Boolean);
  const same = people_.filter((person) => (person.names || []).some((item) => String(item.displayName || '').toLowerCase() === name.toLowerCase()));
  const chosen = same[0] || (people_.length === 1 ? people_[0] : null);
  return messageNumber(chosen?.phoneNumbers);
}
