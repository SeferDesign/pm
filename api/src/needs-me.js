// Needs Me for one person: what the page and the sidebar's count read (routes/attention.js), and the count a phone's app icon
// carries while pm is closed (notifications/service.js), so the two cannot disagree.
import { readAttention } from './attention.js';
import { readEmail } from './email.js';
import { readEmailReplies } from './email-replies.js';
import { readSnoozes } from './email-snoozes.js';
import { loadPlanning, planningZone } from './planning/settings.js';
import { lateBefore } from './planning/time.js';
import { readPreferences } from './preferences.js';

/**
 * `{ count, sections, mail }` for `userId` on `today`. Email is read at Gmail (kept a minute, never saved) and only for people who
 * turned it on; Gmail trouble is a notice (`mail.notice`, and `mail.failed` when a read failed), not an error. `cachedOnly` never waits
 * on Gmail. `mailMaxAge` (ms) accepts an older read of it. `credentials()` is asked only when there is mail to read. `withEmail` is false for a credential that may not use it.
 */
export async function readNeedsMe({ store, userId, today, credentials, fetch, gmail, reviews = [], mentions = [], cachedOnly = false, withEmail = true, mailMaxAge, now = Date.now() }) {
  const preferences = await readPreferences(store, userId);
  // A conversation you snoozed in pm is left out until its moment (email-snoozes.js) and listed apart.
  const mailAccounts = !withEmail ? [] : preferences.google_accounts.filter((account) => account.email && !account.disabled).map((account) => account.account_id);
  const mail = mailAccounts.length
    ? await readEmail({ credentials: await credentials(), query: preferences.email_query, fetch, gmail, accountIds: mailAccounts, snoozes: await readSnoozes(store, userId), today, cachedOnly, maxAge: mailMaxAge })
      .catch((error) => ({ threads: [], snoozed: [], notice: error.message, failed: true }))
    : { threads: [], snoozed: [], notice: null };
  const emailReplies = withEmail ? await readEmailReplies({ store, userId, credentials, fetch, gmail, cachedOnly }) : new Map();
  const zone = planningZone(await loadPlanning(store, userId).catch(() => ({})));
  return { ...await readAttention({ store, today, lateBefore: lateBefore(today, now, zone), email: mail.threads, emailReplies, reviews, mentions, now }), mail };
}
