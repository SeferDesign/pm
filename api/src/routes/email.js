import * as realGmail from '../gmail.js';
import { clearEmailCache, emailAccounts } from '../email.js';
import { fail, text } from './inputs.js';

/**
 * Email on Needs Me (SDC-246): open a conversation, archive it, reply to it. All of it happens at Gmail; pm saves nothing. The list itself
 * comes with Needs Me (GET /attention, section `email`).
 */
export function emailRoutes({ credentialsNow, fetch, gmail = realGmail, v1 }) {
  // The Google account a conversation belongs to, which must be one that granted Gmail.
  async function accountOf(req) {
    const { ready, reconnect } = emailAccounts(await credentialsNow());
    const found = ready.find((credential) => String(credential.accountId) === String(req.params.account));
    if (found) return found;
    return fail(reconnect.some((credential) => String(credential.accountId) === String(req.params.account)) ? 409 : 404, 'That Google account cannot read email. Connect it again under Accounts, and allow email');
  }
  // What Google says is for the person to read, but its status must not look like pm's own (a 401 would sign the app out).
  const atGmail = (work) => work.catch((error) => fail(502, error.message));
  const threadId = (req) => (/^[A-Za-z0-9]+$/.test(req.params.thread) ? req.params.thread : fail(400, 'Not a conversation'));

  v1.get('/email/:account/:thread', async (req, res) => {
    const credential = await accountOf(req);
    res.json(await atGmail(gmail.getThread(credential.token, threadId(req), { account: credential, fetch })));
  });

  v1.post('/email/:account/:thread/archive', async (req, res) => {
    const credential = await accountOf(req);
    await atGmail(gmail.archiveThread(credential.token, threadId(req), { fetch }));
    clearEmailCache(credential.accountId);
    res.json({ ok: true });
  });

  // "Delete": into Gmail's Trash, where it stays for 30 days. pm never deletes mail for good.
  v1.post('/email/:account/:thread/trash', async (req, res) => {
    const credential = await accountOf(req);
    await atGmail(gmail.trashThread(credential.token, threadId(req), { fetch }));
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
    const target = [...thread.thread].reverse().find((message) => message.from_email?.toLowerCase() !== credential.label.toLowerCase()) || thread.thread[thread.thread.length - 1];
    if (!target) fail(404, 'That conversation is empty');
    const { to, cc } = gmail.replyRecipients(target, { self: credential.label, all: req.body?.all === true });
    if (!to.length) fail(400, 'There is nobody to reply to');
    const raw = gmail.replyMime({ from: credential.label, to, cc, subject: thread.subject, body, inReplyTo: target.message_id, references: target.references });
    await atGmail(gmail.sendReply(credential.token, { threadId: id, raw }, { fetch }));
    if (req.body?.archive !== false) await atGmail(gmail.archiveThread(credential.token, id, { fetch }));
    clearEmailCache(credential.accountId);
    res.json({ ok: true, sent_to: to.map((address) => address.email) });
  });
}
