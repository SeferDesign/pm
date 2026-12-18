import * as realGmail from '../gmail.js';
import { readWithCredentials } from '../accounts.js';
import { listBizClients } from '../biz.js';
import { peopleOf, suggestClients } from '../email-clients.js';
import { clearEmailCache, emailAccounts } from '../email.js';
import { isDay, snoozeThread, wakeThread } from '../email-snoozes.js';
import { fail, snoozeMoment, text } from './inputs.js';

/**
 * Email on Needs Me (SDC-246): open a conversation, archive it, reply to it. All of it happens at Gmail; pm saves no mail. The list itself
 * comes with Needs Me (GET /attention, section `email`). Snoozing (SDC-255) is pm's own, since Gmail's is not in its API: pm only remembers the
 * day (email-snoozes.js).
 */
export function emailRoutes({ credentialsNow, fetch, findTask, gmail = realGmail, oauth, store, v1 }) {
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

  // Biz's clients, for matching an email's addresses to a client (email-clients.js): kept for ten minutes, and a Biz that cannot be reached just means no match from it.
  let bizKept = null;
  async function bizClients() {
    if (bizKept && bizKept.expires > Date.now()) return bizKept.clients;
    const biz = (await credentialsNow()).biz || [];
    const clients = biz.length && oauth?.biz ? await readWithCredentials(biz, (token) => listBizClients(token, { oauth, fetch }), { what: 'Biz' }).catch(() => []) : [];
    bizKept = { clients, expires: Date.now() + 600_000 };
    return clients;
  }
  const clientChoice = ({ client, reason, how }) => ({ slug: client.slug, name: client.name, color: client.color ?? null, reason, how });
  /** The clients this conversation may be for (best first), from who is on it. */
  async function clientsFor(thread, credential) {
    const [clients, history, biz] = await Promise.all([store.listClients(), store.listEmailClientHistory(), bizClients()]);
    return suggestClients({ people: peopleOf(thread.thread, credential.label), clients, biz, history }).slice(0, 4).map(clientChoice);
  }
  const linkedTasks = async (credential, id) => {
    const clients = new Map((await store.listClients({ status: 'all' })).map((client) => [client.id, client.name]));
    return (await store.listEmailTasks(credential.accountId, id)).map((task) => ({ id: task.task_id, title: task.title, state: task.state, client: clients.get(task.client_id) ?? null }));
  };

  v1.get('/email/:account/:thread', async (req, res) => {
    const credential = await accountOf(req);
    const thread = await atGmail(gmail.getThread(credential.token, threadId(req), { account: credential, fetch }));
    // Who a reply would go to (and a reply to all), so the person sees it before writing.
    const target = gmail.replyTarget(thread.thread, credential.label);
    const plan = (all) => (target ? gmail.replyRecipients(target, { self: credential.label, all }) : { to: [], cc: [] });
    res.json({ ...thread, reply: plan(false), reply_all: plan(true), tasks: await linkedTasks(credential, thread.id) });
  });

  // What a task made from this conversation starts with (SDC-255): a title, a description that says who it is from and carries the start of the latest
  // message and a link to it at Gmail, and the client it is probably for with why (`client`, and `alternatives`).
  v1.get('/email/:account/:thread/task', async (req, res) => {
    const credential = await accountOf(req);
    const thread = await atGmail(gmail.getThread(credential.token, threadId(req), { account: credential, fetch }));
    const [best, ...alternatives] = await clientsFor(thread, credential);
    res.json({ ...taskDraft(thread, credential), client: best ?? null, alternatives });
  });

  // Connects the conversation to a task that is already there, and the other way (DELETE). pm keeps the subject, the sender and who was on it, never the text.
  v1.post('/email/:account/:thread/tasks', async (req, res) => {
    const credential = await accountOf(req);
    const task = await findTask(req.body?.task_id ?? fail(400, 'task_id is the task to connect'));
    const thread = await atGmail(gmail.getThread(credential.token, threadId(req), { account: credential, fetch }));
    const people = peopleOf(thread.thread, credential.label);
    await store.linkTaskEmail(task.id, { accountId: credential.accountId, threadId: thread.id, subject: thread.subject, fromName: thread.from_name, fromEmail: thread.from_email, people: people.map((person) => person.email) });
    res.status(201).json({ ok: true, tasks: await linkedTasks(credential, thread.id) });
  });
  v1.delete('/email/:account/:thread/tasks/:task', async (req, res) => {
    const credential = await accountOf(req);
    if (!await store.unlinkTaskEmail(Number(req.params.task), credential.accountId, threadId(req))) fail(404, 'That task is not connected to this email');
    res.json({ ok: true, tasks: await linkedTasks(credential, req.params.thread) });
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
      // at: the moment it comes back, when it is at a time of day (ISO 8601; `until` is that moment's day for the person).
      const at = snoozeMoment(req.body?.at);
      await snoozeThread(store, req.authUserId, { accountId: credential.accountId, threadId: id, until, at: at && Date.parse(at) });
    }
    res.json({ ok: true, until });
  });
}

const quotedTail = /^(on .{5,200} wrote:|-{2,} ?original message ?-{2,}|from: .+)$/i;
/** The start of a message without what it quotes: lines starting with ">" and everything from "On … wrote:" on. */
export function freshText(text, limit = 700) {
  const lines = [];
  for (const line of String(text || '').split('\n')) {
    if (quotedTail.test(line.trim())) break;
    if (!line.trim().startsWith('>')) lines.push(line);
  }
  const kept = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return kept.length > limit ? `${kept.slice(0, limit).replace(/\s+\S*$/, '')}…` : kept;
}

const listed = (people) => (people || []).map((address) => (address.name ? `${address.name} <${address.email}>` : address.email)).join(', ');
const when = (iso) => (iso ? new Date(iso).toUTCString().replace(' GMT', ' UTC') : null);

/** A title and a description (Markdown) for a task made from a conversation: `{ title, body }`. */
export function taskDraft(thread, credential) {
  const last = thread.thread[thread.thread.length - 1];
  const title = String(thread.subject || '').replace(/^((re|fwd?|fw)\s*:\s*)+/i, '').trim() || '(no subject)';
  const from = last ? (last.from_email ? `${last.from_name && last.from_name !== last.from_email ? `${last.from_name} ` : ''}<${last.from_email}>` : last.from_name) : thread.from_name;
  const quote = freshText(last?.text);
  const link = `https://mail.google.com/mail/u/${encodeURIComponent(credential.label)}/#all/${thread.id}`;
  const lines = [
    `**From:** ${from}`, last?.to?.length && `**To:** ${listed(last.to)}`, last?.cc?.length && `**Cc:** ${listed(last.cc)}`, when(last?.sent_at || last?.at) && `**Sent:** ${when(last.sent_at || last.at)}`,
    thread.messages > 1 && `**Conversation:** ${thread.messages} messages`,
    quote && `\n${quote.split('\n').map((line) => `> ${line}`).join('\n')}`,
    `\n[Open in Gmail](${link})`
  ].filter(Boolean);
  return { title: title.slice(0, 500), body: lines.join('\n\n').replace(/\n\n\n/g, '\n\n') };
}
