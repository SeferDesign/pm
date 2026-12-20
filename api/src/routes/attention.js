import { readAttention } from '../attention.js';
import { readEmail } from '../email.js';
import { readSnoozes } from '../email-snoozes.js';
import { readPreferences } from '../preferences.js';
import { fail } from './inputs.js';

export function attentionRoutes({ credentialsNow, fetch, gmail, notifier, store, v1 }) {
  // What needs the person now, by reason (see attention.js). `today` is the day it is for them (YYYY-MM-DD); `summary=true` answers only
  // the count, which is what the sidebar asks for (it never waits on Gmail: it counts the mail read last).
  v1.get('/attention', async (req, res) => {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || '')) ? String(req.query.today) : fail(400, 'today must be a day like 2026-12-14');
    // Email is read at Gmail (kept a minute, never saved) and only for people who turned it on; Gmail trouble is a notice, not an error.
    const preferences = await readPreferences(store, req.authUserId);
    // A conversation you snoozed in pm is left out until its moment (email-snoozes.js) and listed apart as `email_snoozed`.
    const mailAccounts = preferences.google_accounts.filter((account) => account.email && !account.disabled).map((account) => account.account_id);
    const mail = mailAccounts.length
      ? await readEmail({ credentials: await credentialsNow(), query: preferences.email_query, fetch, gmail, accountIds: mailAccounts, snoozes: await readSnoozes(store, req.authUserId), today, cachedOnly: req.query.summary === 'true' })
        .catch((error) => ({ threads: [], snoozed: [], notice: error.message }))
      : { threads: [], snoozed: [], notice: null };
    const found = await readAttention({
      store, today, email: mail.threads, reviews: (await notifier.reviewRequests?.().catch(() => [])) || [], mentions: (await notifier.mentions?.().catch(() => [])) || [], now: Date.now()
    });
    res.json(req.query.summary === 'true' ? { count: found.count } : { ...found, email_notice: mail.notice, email_snoozed: mail.snoozed });
  });

  // "Got it": a mention leaves the list. A newer one on the same thread is a new mention and comes back.
  v1.post('/attention/mentions/dismiss', async (req, res) => {
    const key = String(req.body?.key || '');
    if (!key) fail(400, 'key is the mention to dismiss');
    await notifier.dismissMention?.(key);
    res.json({ ok: true });
  });
}
