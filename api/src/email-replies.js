// An email answer to something you are waiting on. A waiting task with a connected conversation (task_emails) has its reply when someone who was
// on it writes there after the wait began: the task then reads as answered (`new_reply`), as with a comment, until you say Handled or Wait again.
// Worked out from Gmail when it is read, so nothing is saved, nothing changes at any source and nothing from the mail reaches AI. Only headers are read.
import { emailLink } from './email-links.js';
import { emailAccounts, sendersOf } from './email.js';
import * as realGmail from './gmail.js';
import { googleUse, readPreferences } from './preferences.js';

/**
 * The reply a conversation holds for a wait that began at `since`, or null. Careful on purpose (a wrong wake is worse than a missed one): only
 * someone in `people` counts, auto-replies and the like are passed over, and nothing does once you have written after them.
 */
export function replyIn(messages, { since, people, own }) {
  const from = Date.parse(since);
  for (const message of [...messages].reverse()) {
    if (message.at <= from) return null;
    if (message.automated) continue;
    if (message.mine || own.has(message.from_email)) return null;
    if (people.has(message.from_email)) return message;
  }
  return null;
}

/**
 * `Map(task id -> { from_name, at, account_id, thread_id, url, opens_in })` of the waiting tasks (or only `taskId`) answered by email, read from the accounts this
 * person has email on for. Gmail trouble means no reply, never an error. The caller checks that the request may use email.
 */
export async function readEmailReplies({ store, userId, credentials, fetch, gmail = realGmail, taskId = null, cachedOnly = false }) {
  const found = new Map();
  try {
    const links = (await store.listWaitingEmailLinks()).filter((link) => taskId === null || link.task_id === taskId);
    if (!links.length) return found;
    const used = (await readPreferences(store, userId)).google_accounts.filter((account) => account.email && !account.disabled).map((account) => account.account_id);
    if (!links.some((link) => used.includes(link.account_id))) return found;
    const all = await credentials();
    const ready = new Map(emailAccounts(all).ready.map((credential) => [Number(credential.accountId), credential]));
    const useOf = await googleUse(store, userId);
    // Your own addresses: a message from any of them is not an answer.
    const own = new Set((all.google || []).map((credential) => String(credential.label || '').toLowerCase()));
    await Promise.all(links.map(async (link) => {
      const credential = used.includes(link.account_id) && ready.get(link.account_id);
      if (!credential) return;
      const messages = await sendersOf(credential, link.thread_id, { fetch, gmail, cachedOnly }).catch(() => []);
      const people = new Set([...link.people, link.from_email].filter(Boolean).map((email) => email.toLowerCase()));
      const reply = replyIn(messages, { since: link.hold_since, people, own });
      const best = found.get(link.task_id);
      if (reply && !(best && Date.parse(best.at) >= reply.at)) {
        const opens = emailLink({ client: useOf(link.account_id).email_client, account: credential.label, threadId: link.thread_id, messageId: reply.message_id });
        found.set(link.task_id, { from_name: reply.from_name.slice(0, 80), at: new Date(reply.at).toISOString(), account_id: link.account_id, thread_id: link.thread_id, url: opens.url, opens_in: opens.client });
      }
    }));
  } catch (error) {
    console.warn(`email replies could not be read: ${error.message}`);
  }
  return found;
}

/** The task as answered, when it is in `replies`. */
export const withEmailReply = (task, replies) => (replies.has(task.id) ? { ...task, new_reply: true, email_reply: replies.get(task.id) } : task);
