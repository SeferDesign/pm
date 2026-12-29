import { readNeedsMe } from '../needs-me.js';
import { may } from '../routing/access.js';
import { fail } from './inputs.js';

export function attentionRoutes({ credentialsNow, fetch, gmail, notifier, store, v1 }) {
  // What needs the person now, by reason (see attention.js). `today` is the day it is for them (YYYY-MM-DD); `summary=true` answers only
  // the count, which is what the sidebar asks for (it never waits on Gmail: it counts the mail read last).
  v1.get('/attention', async (req, res) => {
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.today || '')) ? String(req.query.today) : fail(400, 'today must be a day like 2026-12-14');
    const { mail, ...found } = await readNeedsMe({
      store, userId: req.authUserId, today, credentials: credentialsNow, fetch, gmail, cachedOnly: req.query.summary === 'true',
      withEmail: may(req, 'email'),
      reviews: (await notifier.reviewRequests?.().catch(() => [])) || [], mentions: (await notifier.mentions?.().catch(() => [])) || []
    });
    res.json(req.query.summary === 'true' ? { count: found.count, projects: found.projects } : { ...found, email_notice: mail.notice, email_snoozed: mail.snoozed });
  });

  // "Got it": a mention leaves the list. A newer one on the same thread is a new mention and comes back.
  v1.post('/attention/mentions/dismiss', async (req, res) => {
    const key = String(req.body?.key || '');
    if (!key) fail(400, 'key is the mention to dismiss');
    await notifier.dismissMention?.(key);
    res.json({ ok: true });
  });
}
