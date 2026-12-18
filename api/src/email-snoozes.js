// Snoozing email (SDC-255). Gmail's own snooze cannot be reached from its API, so pm keeps its own: a conversation snoozed here leaves
// Needs Me until the day you chose, and comes back then (or sooner, when someone writes again, as Gmail's does). It stays in your Gmail inbox:
// nothing changes at Gmail. A snooze is a few bytes kept per person (the account, the conversation, the day and when it was set), in the settings.

const settingName = (userId) => (userId ? `email_snoozes_user_${Number(userId)}` : 'email_snoozes');
const keyOf = (accountId, threadId) => `${accountId}:${threadId}`;
/** How long a snooze that has ended is kept (so the row can say it woke) before it is forgotten. */
const KEEP_DAYS = 30;

const dayAgo = (days, now) => new Date(now - days * 86_400_000).toISOString().slice(0, 10);

/** Whether `value` is a real day (YYYY-MM-DD). */
export const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

/** A person's snoozes: `{ "account:thread": { until: "2026-12-20", at: 1766253600000, since: 1766000000000 } }` (`at`, when it comes back at a time of day). */
export async function readSnoozes(store, userId) {
  try {
    const saved = JSON.parse((await store.getSetting(settingName(userId))) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch {
    return {}; // unreadable: start again from nothing
  }
}

const write = (store, userId, snoozes) => store.setSetting(settingName(userId), JSON.stringify(snoozes));

/** Snoozes a conversation until `until` (a day, which it comes back on, or the moment `at` on that day), and forgets any that ended long ago. */
export async function snoozeThread(store, userId, { accountId, threadId, until, at = null, now = Date.now() }) {
  const snoozes = await readSnoozes(store, userId);
  const oldest = dayAgo(KEEP_DAYS, now);
  const kept = Object.fromEntries(Object.entries(snoozes).filter(([, snooze]) => snooze?.until >= oldest));
  kept[keyOf(accountId, threadId)] = { until, ...(at && { at }), since: now };
  await write(store, userId, kept);
}

/** Wakes a conversation at once (or forgets it, once it was archived or answered). */
export async function wakeThread(store, userId, { accountId, threadId }) {
  const snoozes = await readSnoozes(store, userId);
  if (!(keyOf(accountId, threadId) in snoozes)) return;
  delete snoozes[keyOf(accountId, threadId)];
  await write(store, userId, snoozes);
}

/**
 * Splits conversations into those to show and those asleep on `today` (a day). One is asleep until its day, unless someone wrote in it since it
 * was snoozed. One whose snooze has ended says so: `woke: true`, with `snoozed_until`. Each asleep one carries `snoozed_until`.
 */
export function applySnoozes(threads, snoozes, today, now = Date.now()) {
  const awake = [];
  const asleep = [];
  for (const thread of threads) {
    const snooze = snoozes[keyOf(thread.account_id, thread.id)];
    if (!snooze) { awake.push(thread); continue; }
    const written = thread.at ? Date.parse(thread.at) : 0;
    if (written > snooze.since) awake.push(thread);
    else if (snooze.at ? snooze.at > now : snooze.until > today) asleep.push({ ...thread, snoozed_until: snooze.until, ...(snooze.at && { snoozed_at: new Date(snooze.at).toISOString() }) });
    else awake.push({ ...thread, woke: true, snoozed_until: snooze.until, ...(snooze.at && { snoozed_at: new Date(snooze.at).toISOString() }) });
  }
  return { awake, asleep };
}
