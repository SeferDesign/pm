// Gmail (SDC-246): your inbox as a source of rows on Needs Me. Nothing here is saved: a thread is read from Gmail when it is
// asked for, and archiving or replying is done at Gmail, so the mail lives in one place. Uses the same Google connection as the
// calendar (google.js), with the gmail.modify scope: read, archive (change labels) and send, but it cannot delete mail for good.
const gmailApi = 'https://gmail.googleapis.com/gmail/v1/users/me';

export const gmailScope = 'https://www.googleapis.com/auth/gmail.modify';
/**
 * Which mail counts: the inbox's Primary tab, so promotions and notifications do not bury your tasks. A setting can change it. Said as "not in the
 * other tabs" rather than `category:primary`, which finds nothing when Gmail's inbox tabs are turned off.
 */
export const defaultEmailQuery = 'in:inbox -category:promotions -category:social -category:updates -category:forums -category:purchases';
/**
 * Comments and mentions from Google Docs, Sheets and Slides, which Gmail files under Updates. They are addressed to you, so the default search takes
 * them too, as a search of their own: Gmail cannot be trusted to mix "not this tab, unless from them" in one.
 */
export const docCommentQuery = 'in:inbox from:comments-noreply@docs.google.com';
/** How many conversations Needs Me shows at most. */
export const emailLimit = 25;

/** Whether an account's granted scopes (as Google reported them when it was connected) include Gmail. */
export const hasGmailScope = (scopes) => String(scopes || '').split(/\s+/).includes(gmailScope);

async function call(path, { token, method = 'GET', query, body, fetch = globalThis.fetch, what = 'Gmail' }) {
  const search = query ? `?${new URLSearchParams(Object.entries(query).flatMap(([key, value]) => (Array.isArray(value) ? value.map((item) => [key, item]) : [[key, value]])))}` : '';
  const response = await fetch(`${gmailApi}${path}${search}`, {
    method, headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000)
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok) {
    const message = answer?.error?.message || `HTTP ${response.status}`;
    // A token without the Gmail scope, or a project that has not turned the Gmail API on.
    const hint = response.status === 403 ? ' (reconnect Google to include email, and turn the Gmail API on in the Google Cloud project)' : '';
    throw Object.assign(new Error(`${what}: ${message}${hint}`), { status: response.status });
  }
  return answer;
}

const header = (message, name) => (message?.payload?.headers || []).find((item) => item.name.toLowerCase() === name)?.value || '';

/** `"Dana Lee" <dana@example.com>` as `{ name, email }`. */
export function parseAddress(value) {
  const text = String(value || '').trim();
  const angle = text.match(/^(.*?)\s*<([^<>]+)>\s*$/);
  if (angle) return { name: angle[1].replace(/^"|"$/g, '').trim() || null, email: angle[2].trim() };
  return { name: null, email: text };
}

/** A list of addresses ("a@x.com, Dana <d@x.com>") as `{ name, email }` each; commas inside quotes stay. */
export const parseAddresses = (value) => String(value || '').match(/(?:[^,"]|"[^"]*")+/g)?.map((part) => parseAddress(part)).filter((address) => address.email) || [];

const shown = (address) => address.name || address.email || 'Unknown sender';

/** When a message says it was written (its Date header), as an ISO time, or null when it is missing or unreadable. */
const sentAt = (message) => {
  const value = Date.parse(header(message, 'date'));
  return Number.isNaN(value) ? null : new Date(value).toISOString();
};

/** A conversation as a Needs Me row, from a `threads.get` read with the metadata format. */
export function normalizeThread(thread, { account = null } = {}) {
  const messages = thread.messages || [];
  const last = messages[messages.length - 1];
  if (!last) return null;
  // The last word was yours: the ball is with them, so it is not waiting on you.
  if ((last.labelIds || []).includes('SENT') && !(last.labelIds || []).includes('INBOX')) return null;
  const first = messages[0];
  const from = parseAddress(header(last, 'from'));
  return {
    id: thread.id,
    account_id: account?.accountId ?? null,
    account: account?.label ?? null,
    subject: header(first, 'subject').trim() || '(no subject)',
    from_name: shown(from),
    from_email: from.email || null,
    // Who the last message was addressed to, and when it was written (`at` is when Gmail received it).
    to: parseAddresses(header(last, 'to')), cc: parseAddresses(header(last, 'cc')), sent_at: sentAt(last),
    snippet: String(last.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim(),
    at: last.internalDate ? new Date(Number(last.internalDate)).toISOString() : null,
    unread: messages.some((message) => (message.labelIds || []).includes('UNREAD')),
    messages: messages.length
  };
}

// Each account's conversations as last read, by id, with Gmail's `historyId` for them then: one that has not moved is not read again.
// In memory only, and only what the last listing had.
const readThreads = new Map();

/**
 * The conversations in the inbox that match `query`, newest first, as Needs Me rows. Gmail answers a list of ids, and each is read
 * for its headers and snippet only (no bodies) so a screenful is quick.
 */
export async function listInbox(token, { query = defaultEmailQuery, max = emailLimit, account = null, fetch } = {}) {
  const asked = query || defaultEmailQuery;
  // A search of your own is left as you wrote it.
  const searches = asked === defaultEmailQuery ? [asked, docCommentQuery] : [asked];
  const lists = await Promise.all(searches.map((q) => call('/threads', { token, fetch, what: 'Gmail inbox', query: { q, maxResults: String(max) } })));
  const found = [...new Map(lists.flatMap((list) => list.threads || []).map((thread) => [thread.id, thread])).values()];
  const failures = [];
  const owner = `${account?.accountId ?? token}|${query}`;
  const kept = readThreads.get(owner);
  const next = new Map();
  const read = await Promise.all(found.map(async (thread) => {
    const was = kept?.get(thread.id);
    if (thread.historyId && was?.historyId === thread.historyId) {
      next.set(thread.id, was);
      return was.thread;
    }
    try {
      const full = await call(`/threads/${encodeURIComponent(thread.id)}`, {
        token, fetch, what: 'Gmail thread', query: { format: 'metadata', metadataHeaders: ['From', 'To', 'Cc', 'Subject', 'Date'] }
      });
      if (thread.historyId) next.set(thread.id, { historyId: thread.historyId, thread: full });
      return full;
    } catch (error) {
      failures.push(error);
      return null;
    }
  }));
  readThreads.set(owner, next);
  // Gmail listed conversations but none could be read: say why (a token without Gmail, say) rather than show an empty inbox.
  if (failures.length && failures.length === read.length) throw failures[0];
  return read.filter(Boolean).map((thread) => normalizeThread(thread, { account })).filter(Boolean).sort((left, right) => String(right.at).localeCompare(String(left.at))).slice(0, max);
}

const decode = (data) => Buffer.from(String(data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** HTML as readable plain text: tags dropped, block ends become line breaks, entities undone. Nothing from the mail is ever shown as HTML. */
export const htmlToText = (html) => String(html || '')
  .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** The text of a message: its plain-text part, else its HTML part as text. */
export function bodyText(part) {
  const found = { plain: null, html: null };
  const walk = (node) => {
    if (!node) return;
    if (node.mimeType === 'text/plain' && node.body?.data && found.plain === null) found.plain = decode(node.body.data);
    else if (node.mimeType === 'text/html' && node.body?.data && found.html === null) found.html = decode(node.body.data);
    for (const child of node.parts || []) walk(child);
  };
  walk(part);
  return (found.plain ?? (found.html === null ? '' : htmlToText(found.html))).replace(/\r\n/g, '\n').trim();
}

const partHeader = (part, name) => header({ payload: part }, name);
/** A picture this small that the message's HTML shows in place is a signature's logo or icon, not something sent to you. */
const logoBytes = 100 * 1024;
const signatures = new Set(['application/pkcs7-signature', 'application/x-pkcs7-signature', 'application/pgp-signature']);

/** The files attached to a message, as `{ filename, size }` (SDC-336). Only their names are read, never their contents. */
export function attachmentsOf(payload) {
  const parts = [];
  const walk = (node) => {
    if (!node) return;
    parts.push(node);
    for (const child of node.parts || []) walk(child);
  };
  walk(payload);
  const html = parts.filter((part) => part.mimeType === 'text/html' && !part.filename && part.body?.data).map((part) => decode(part.body.data)).join('');
  const inPlace = (part) => {
    const id = partHeader(part, 'content-id').trim().replace(/^<|>$/g, '');
    return Boolean(id) && String(part.mimeType).startsWith('image/') && (part.body?.size ?? 0) < logoBytes && html.includes(`cid:${id}`);
  };
  return parts.filter((part) => part.filename && !signatures.has(part.mimeType) && !inPlace(part))
    .map((part) => ({ filename: part.filename, size: part.body?.size ?? null }));
}

/** One message as the modal shows it. */
export function normalizeMessage(message) {
  const from = parseAddress(header(message, 'from'));
  return {
    id: message.id,
    from_name: shown(from), from_email: from.email || null,
    to: parseAddresses(header(message, 'to')), cc: parseAddresses(header(message, 'cc')),
    at: message.internalDate ? new Date(Number(message.internalDate)).toISOString() : null, sent_at: sentAt(message),
    sent: (message.labelIds || []).includes('SENT'),
    text: bodyText(message.payload).slice(0, 20_000),
    attachments: attachmentsOf(message.payload),
    message_id: header(message, 'message-id') || null, references: header(message, 'references') || null, reply_to: header(message, 'reply-to') || null
  };
}

/** A whole conversation, oldest message first. */
export async function getThread(token, id, { account = null, fetch } = {}) {
  const thread = await call(`/threads/${encodeURIComponent(id)}`, { token, fetch, what: 'Gmail thread', query: { format: 'full' } });
  const messages = (thread.messages || []).map(normalizeMessage);
  const summary = normalizeThread(thread, { account }) || { id: thread.id, account_id: account?.accountId ?? null, account: account?.label ?? null, subject: '(no subject)', from_name: '', from_email: null, to: [], cc: [], sent_at: null, snippet: '', at: null, unread: false, messages: messages.length };
  // normalizeThread leaves out a thread you spoke last in; this is a thread you opened, so it is shown whatever it says.
  return { ...summary, subject: header(thread.messages?.[0], 'subject').trim() || summary.subject, messages: messages.length, thread: messages, inbox: (thread.messages || []).some((message) => (message.labelIds || []).includes('INBOX')) };
}

/** Subjects that mail programs and calendars write themselves: out of office, bounces, answers to invitations. */
const autoSubject = /^\s*(automatic reply|auto[- ]?reply|auto[- ]?response|auto:|out of( the)? office|ooo\b|undeliver|delivery status notification|delivery (has )?failed|returned mail|mail delivery|accepted:|declined:|tentative(ly accepted)?:)/i;
/** Whether a message was sent by a program rather than written by someone: an auto-reply, a bounce, a list or bulk mail. */
function isAutomated(message) {
  const value = (name) => header(message, name).trim().toLowerCase();
  return (value('auto-submitted') !== '' && value('auto-submitted') !== 'no')
    || ['x-autoreply', 'x-autorespond', 'x-auto-response-suppress', 'list-id', 'list-unsubscribe'].some((name) => value(name) !== '')
    || /^(bulk|list|junk|auto_reply)$/.test(value('precedence'))
    || value('return-path') === '<>' || value('content-type').startsWith('multipart/report')
    || /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster)([+@]|$)/.test(parseAddress(header(message, 'from')).email.toLowerCase())
    || autoSubject.test(header(message, 'subject'));
}
const senderHeaders = ['From', 'Subject', 'Auto-Submitted', 'X-Autoreply', 'X-Autorespond', 'X-Auto-Response-Suppress', 'List-Id', 'List-Unsubscribe', 'Precedence', 'Return-Path', 'Content-Type', 'Message-ID'];

/**
 * Who wrote each message of a conversation and when, oldest first, from its headers only (no text is read): `{ from_name, from_email, at, message_id, mine, automated }`.
 * Drafts, spam and trashed messages are left out.
 */
export async function threadSenders(token, id, { fetch } = {}) {
  const thread = await call(`/threads/${encodeURIComponent(id)}`, { token, fetch, what: 'Gmail thread', query: { format: 'metadata', metadataHeaders: senderHeaders } });
  return (thread.messages || []).filter((message) => !(message.labelIds || []).some((label) => ['DRAFT', 'SPAM', 'TRASH'].includes(label))).map((message) => {
    const from = parseAddress(header(message, 'from'));
    return { from_name: shown(from), from_email: from.email.toLowerCase(), at: Number(message.internalDate) || 0, message_id: header(message, 'message-id') || null, mine: (message.labelIds || []).includes('SENT'), automated: isAutomated(message) };
  });
}

/** Out of the inbox (the whole conversation); it stays in All Mail and comes back if someone writes again. */
export const archiveThread = (token, id, { fetch } = {}) => call(`/threads/${encodeURIComponent(id)}/modify`, { token, fetch, method: 'POST', what: 'Gmail archive', body: { removeLabelIds: ['INBOX'] } });

/** Into Trash (the whole conversation): Gmail empties it after 30 days, and until then it can be restored. This scope cannot delete for good. */
export const trashThread = (token, id, { fetch } = {}) => call(`/threads/${encodeURIComponent(id)}/trash`, { token, fetch, method: 'POST', what: 'Gmail trash' });

/** The message a reply answers: the last one someone else wrote (yours, if you wrote them all). `self` is your address. */
export const replyTarget = (messages, self) => [...messages].reverse().find((message) => message.from_email?.toLowerCase() !== String(self || '').toLowerCase()) || messages[messages.length - 1] || null;

const clean = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
const asHeader = (address) => (address.name ? `"${clean(address.name).replace(/"/g, '')}" <${clean(address.email)}>` : clean(address.email));
const encodeWord = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`);

/**
 * Who a reply goes to, from the message being answered: its sender (or its Reply-To), and with `all` everyone else on it too,
 * except you. `self` is your address.
 */
export function replyRecipients(message, { self, all = false } = {}) {
  const mine = String(self || '').toLowerCase();
  const direct = parseAddresses(message.reply_to || '').length ? parseAddresses(message.reply_to) : [{ name: message.from_name, email: message.from_email }];
  // Your own message answered again goes to whom you wrote to.
  const to = message.from_email?.toLowerCase() === mine ? message.to : direct;
  const seen = new Set([mine]);
  const unique = (list) => list.filter((address) => address.email && !seen.has(address.email.toLowerCase()) && seen.add(address.email.toLowerCase()));
  const first = unique(to);
  return { to: first, cc: all ? unique([...message.to, ...message.cc]) : [] };
}

/** The message to send, in the format Gmail takes (RFC 2822, base64url): a reply in the same conversation, with the headers that keep it there. */
export function replyMime({ from, to, cc = [], subject, body, inReplyTo = null, references = null }) {
  const lines = [
    from && `From: ${clean(from)}`,
    `To: ${to.map(asHeader).join(', ')}`,
    cc.length && `Cc: ${cc.map(asHeader).join(', ')}`,
    `Subject: ${encodeWord(/^re:/i.test(clean(subject)) ? clean(subject) : `Re: ${clean(subject)}`)}`,
    inReplyTo && `In-Reply-To: ${clean(inReplyTo)}`,
    (references || inReplyTo) && `References: ${clean([references, inReplyTo].filter(Boolean).join(' '))}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64'
  ].filter(Boolean);
  const encoded = Buffer.from(String(body).replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  return Buffer.from(`${lines.join('\r\n')}\r\n\r\n${encoded}`).toString('base64url');
}

/** Sends `raw` (see `replyMime`) as part of the conversation. */
export const sendReply = (token, { threadId, raw }, { fetch } = {}) => call('/messages/send', { token, fetch, method: 'POST', what: 'Gmail send', body: { raw, threadId } });
