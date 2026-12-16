// What the notification screens work out for themselves: which notifications are new to this browser, where one leads, and how
// to say what a test did. (What is notable, and what each person has chosen, is decided by the API.)

export const browserStorageKey = 'pm.browserNotifications';
export const browserChangeEvent = 'pm-browser-notifications';

/** How each choice reads. The order is the one the API sends (`channels`). */
export const channelLabels = {
  neither: { label: 'Neither', description: 'Nothing is sent' },
  push: { label: 'Push', description: 'iPhone, iPad and Mac' },
  email: { label: 'Email', description: 'To your account address' },
  both: { label: 'Push and email', description: 'Both' }
};

export const wantsPush = (channel) => channel === 'push' || channel === 'both';
export const wantsEmail = (channel) => channel === 'email' || channel === 'both';

/** This browser's own choice (it is not one of the channels): `{ enabled, lastId }`, from what localStorage held. */
export function readBrowserSetting(raw) {
  try {
    const saved = JSON.parse(raw || '{}');
    return { enabled: saved?.enabled === true, lastId: Number.isFinite(saved?.lastId) ? saved.lastId : 0 };
  } catch {
    return { enabled: false, lastId: 0 };
  }
}

/** The notifications to show in the browser now: not seen yet, and after the last one already shown, oldest first. */
export function notificationsToShow(notifications, lastId) {
  return [...(notifications || [])].filter((item) => item.unseen && Number(item.id) > Number(lastId || 0)).sort((a, b) => a.id - b.id);
}

/** The highest id among `notifications` and `lastId`: what has now been shown. */
export const newestId = (notifications, lastId = 0) => (notifications || []).reduce((high, item) => Math.max(high, Number(item.id) || 0), Number(lastId) || 0);

/** A pm path ("/tasks/12") as an address on this origin; an address that is already complete is left alone; nothing stays nothing. */
export function notificationLink(url, origin) {
  if (!url) return null;
  if (/^https?:\/\//i.test(url)) return url;
  return `${String(origin || '').replace(/\/+$/, '')}${url.startsWith('/') ? url : `/${url}`}`;
}

/** "5 min ago", "3 h ago", "Dec 8": how long ago, in words short enough for a list. */
export function ago(value, now = Date.now()) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return '';
  const minutes = Math.max(0, Math.round((now - time) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(new Date(time));
}

/** What a test said for each channel it tried, as lines to show: [{ channel, ok, text }]. A channel that is off says nothing. */
export function testLines(result) {
  const names = { email: 'Email', push: 'Push' };
  return Object.entries(names).filter(([key]) => result?.[key] && result[key] !== 'off')
    .map(([key, name]) => ({ channel: name, ok: /^sent/.test(result[key]), text: result[key] }));
}

/** What is not set up on the server for the channel chosen, or null when it is fine. */
export function setupProblem(settings) {
  const problems = [];
  if (wantsEmail(settings.channel) && !settings.email_available) problems.push('Email is not set up on this pm (the server has no SMTP settings), so nothing can be emailed.');
  if (wantsPush(settings.channel) && !settings.push_available) {
    problems.push('Push to iPhone and iPad is not set up on this pm (it needs an Apple push key). On a Mac, the PM app shows them while it is running.');
  }
  return problems.length ? problems : null;
}

/** The count in a digest section's heading: "3". */
export const sectionCount = (section) => (section.count ?? section.items?.length ?? 0);

/** The projects' skips (`{ "12": ["mention"] }`) with a change laid over them, as the API does: a project in `change` gets the list given, and an empty list takes it off. */
export function applyProjectSkips(current, change) {
  const next = { ...(current || {}) };
  for (const [id, list] of Object.entries(change || {})) {
    if (list.length) next[id] = [...list];
    else delete next[id];
  }
  return next;
}

/** The event types skipped for a project, with `key` skipped (`on`) or told about again. */
export const toggleSkip = (list, key, on) => (on ? [...new Set([...(list || []), key])] : (list || []).filter((item) => item !== key));
