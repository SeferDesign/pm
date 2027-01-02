// Email on Needs Me (SDC-246): the inbox of each connected Google account that has granted Gmail, as rows next to your tasks.
// Kept in memory only and never saved: Gmail is the only place the mail lives (see gmail.js).
import * as realGmail from './gmail.js';
import { emailLimit, hasGmailScope } from './gmail.js';
import { applySnoozes } from './email-snoozes.js';

const CACHE_MS = 60_000;
const cache = new Map();
const inflight = new Map();

// Who wrote in each conversation connected to a waiting task (email-replies.js), kept like the inbox.
const senders = new Map();
export const clearEmailCache = (accountId = null) => {
  for (const kept of [cache, senders]) {
    if (accountId === null) kept.clear();
    else for (const key of kept.keys()) if (key.startsWith(`${accountId}|`)) kept.delete(key);
  }
};

/** `gmail.threadSenders`, kept for a minute. `cachedOnly` never waits on Gmail: the last read (or nothing), while a fresh one starts behind it. */
export async function sendersOf(credential, threadId, { fetch, gmail = realGmail, cachedOnly = false }) {
  const key = `${credential.accountId}|${threadId}`;
  const kept = senders.get(key);
  if (kept && Date.now() - kept.at < CACHE_MS) return kept.messages;
  const read = () => gmail.threadSenders(credential.token, threadId, { fetch })
    .then((messages) => { senders.set(key, { messages, at: Date.now() }); return messages; });
  if (!cachedOnly) return read();
  read().catch(() => {});
  return kept?.messages ?? [];
}

/** The Google connections that can read mail, and the ones that connected before email and need connecting again. */
export function emailAccounts(credentials) {
  const google = (credentials.google || []).filter((credential) => credential.accountId);
  return { ready: google.filter((credential) => credential.token && hasGmailScope(credential.scopes)), reconnect: google.filter((credential) => credential.token && !hasGmailScope(credential.scopes)) };
}

async function inboxOf(credential, { query, fetch, gmail, cachedOnly = false, maxAge = CACHE_MS }) {
  const key = `${credential.accountId}|${query}`;
  const kept = cache.get(key);
  if (kept && Date.now() - kept.at < maxAge) return kept.threads;
  if (cachedOnly) {
    // What was read last (however long ago), or nothing yet; a fresh read starts behind it for the next ask.
    if (!inflight.has(key)) inboxOf(credential, { query, fetch, gmail }).catch(() => {});
    return kept?.threads ?? [];
  }
  if (inflight.has(key)) return inflight.get(key);
  const promise = gmail.listInbox(credential.token, { query, max: emailLimit, account: credential, fetch })
    .then((threads) => { cache.set(key, { threads, at: Date.now() }); return threads; })
    .finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

/**
 * What is in the inbox of every account that can read mail, newest first (at most `emailLimit`), as `{ threads, notice }`. `notice` says
 * what keeps some mail from showing (an account to connect again, or Gmail refusing), or is null. A failure never throws: Needs Me still shows the rest.
 * `cachedOnly`: never waits on Gmail (the sidebar's count): the last read, or nothing yet, while a fresh read starts behind it.
 * Given the person's `snoozes` (email-snoozes.js) and `today`, a snoozed conversation is left out of `threads` and listed in `snoozed` instead.
 */
export async function readEmail({ credentials, query, fetch, gmail = realGmail, snoozes = {}, today = null, accountIds = null, cachedOnly = false, maxAge }) {
  // `accountIds`: only these Google accounts (the ones this person uses for email); all of them when it is not given.
  const chosen = (list) => (accountIds ? list.filter((credential) => accountIds.includes(credential.accountId)) : list);
  const accounts = emailAccounts(credentials);
  const ready = chosen(accounts.ready);
  const reconnect = chosen(accounts.reconnect);
  const problems = [];
  let failed = false;
  const lists = await Promise.all(ready.map((credential) => inboxOf(credential, { query, fetch, gmail, cachedOnly, maxAge }).catch((error) => { failed = true; problems.push(`${credential.label}: ${error.message}`); return []; })));
  const found = lists.flat().sort((left, right) => String(right.at).localeCompare(String(left.at)));
  const { awake, asleep } = today ? applySnoozes(found, snoozes, today) : { awake: found, asleep: [] };
  const threads = awake.slice(0, emailLimit);
  for (const credential of reconnect) problems.push(`Reconnect ${credential.label} (Accounts) to include its email`);
  if (!ready.length && !reconnect.length) problems.push('Connect a Google account (Accounts) and switch its email on to include email');
  return { threads, snoozed: asleep, notice: problems.length ? problems.join('. ') : null, ...(failed && { failed }) };
}
