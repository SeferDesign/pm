import * as realGmail from '../gmail.js';
import { clearEmailCache, emailAccounts } from '../email.js';
import { isDay, snoozeThread, wakeThread } from '../email-snoozes.js';
import { fail, text } from './inputs.js';

/**
 * Email on Needs Me (SDC-246): open a conversation, archive it, reply to it. All of it happens at Gmail; pm saves no mail. The list itself
 * comes with Needs Me (GET /attention, section `email`). Snoozing (SDC-255) is pm's own, since Gmail's is not in its API: pm only remembers the
 * day (email-snoozes.js).
 */
export function emailRoutes({ credentialsNow, fetch, gmail = realGmail, store, v1 }) {
  // The Google account a conversation belongs to, which must be one that granted Gmail.
  async function accountOf(req) {
    const { ready, reconnect } = emailAccounts(await credentialsNow());
    const found = ready.find((credential) => String(credential.accountId) === String(req.params.account));
    if (found) return found;
    return fail(reconnect.some((credential) => String(credential.accountId) === String(req.params.account)) ? 409 : 404, 'That Google account cannot read email. Connect it again under Accounts, and allow email');
  }
  // What Google says is for the person to read, but its status must not look like pm's own (a 401 would sign the app out).
  const forget = (req, credential) => wakeThread(store, req.authUserId, { accountId: credential.accountId, threadId: req.params.thread });
  const atGmail = (work) => work.catch((error) => fail(502, error.message));
  const threadId = (req) => (/^[A-Za-z0-9]+$/.test(req.params.thread) ? req.params.thread : fail(400, 'Not a conversation'));

  v1.get('/email/:account/:thread', async (req, res) => {
    const credential = await accountOf(req);
    const thread = await atGmail(gmail.getThread(credential.token, threadId(req), { account: credential, fetch }));
    // Who a reply would go to (and a reply to all), so the person sees it before writing.
    const target = gmail.replyTarget(thread.thread, credential.label);
    const plan = (all) => (target ? gmail.replyRecipients(target, { self: credential.label, all }) : { to: [], cc: [] });
    res.json({ ...thread, reply: plan(false), reply_all: plan(true) });
  });

  v1.post('/email/:account/:thread/archive', async (req, res) => {
    const credential = await accountOf(req);
    await atGmail(gmail.archiveThread(credential.token, threadId(req), { fetch }));
    await forget(req, credential);
    clearEmailCache(credential.accountId);
    res.json({ ok: true });
  });

  // "Delete": into Gmail's Trash, where it stays for 30 days. pm never deletes mail for good.
  v1.post('/email/:account/:thread/trash', async (req, res) => {
    const credential = await accountOf(req);
    await atGmail(gmail.trashThread(credential.token, threadId(req), { fetch }));
    await forget(req, credential);
    clearEmailCache(credential.accountId);
    res.json({ ok: true });
  });

  // body: the reply's text. all: reply to everyone. archive: also take the conversation out of the inbox once it is sent.
  v1.post('/email/:account/:thread/reply', async (req, res) => {
    const credential = await accountOf(req);
    const id = threadId(req);
    const body = text(req.body?.body) || fail(400, 'Write a reply first');
    if (body.length > 50_000) fail(400, 'That reply is too long');
    const thread = await atGmail(gmail.getThread(credential.token, id, { account: credential, fetch }));
    // Answer the last message someone else wrote (yours, if you wrote them all).
    const target = gmail.replyTarget(thread.thread, credential.label);
    if (!target) fail(404, 'That conversation is empty');
    const { to, cc } = gmail.replyRecipients(target, { self: credential.label, all: req.body?.all === true });
    if (!to.length) fail(400, 'There is nobody to reply to');
    const raw = gmail.replyMime({ from: credential.label, to, cc, subject: thread.subject, body, inReplyTo: target.message_id, references: target.references });
    await atGmail(gmail.sendReply(credential.token, { threadId: id, raw }, { fetch }));
    if (req.body?.archive !== false) await atGmail(gmail.archiveThread(credential.token, id, { fetch }));
    await forget(req, credential);
    clearEmailCache(credential.accountId);
    res.json({ ok: true, sent_to: to.map((address) => address.email) });
  });

  // until: the day it comes back on (YYYY-MM-DD, as the person's calendar reads); null wakes it now. Only pm knows: it stays in the Gmail inbox.
  v1.post('/email/:account/:thread/snooze', async (req, res) => {
    const credential = await accountOf(req);
    const id = threadId(req);
    const until = req.body?.until ?? null;
    if (until === null) await wakeThread(store, req.authUserId, { accountId: credential.accountId, threadId: id });
    else {
      if (!isDay(until)) fail(400, 'until must be a day like 2026-12-20, or null to wake it now');
      if (until > new Date(Date.now() + 400 * 86_400_000).toISOString().slice(0, 10)) fail(400, 'Snooze for a year at most');
      await snoozeThread(store, req.authUserId, { accountId: credential.accountId, threadId: id, until });
    }
    res.json({ ok: true, until });
  });
}
