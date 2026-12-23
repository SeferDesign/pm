// Where a link to an email opens (SDC-255). Each person picks, per Google account, Gmail on the web or a mail app. Every link is built here, so the
// web app, the Apple apps and task descriptions agree.

export const emailClients = ['web', 'apple_mail', 'mimestream'];
export const defaultEmailClient = 'web';
/** What a link says it opens. */
export const emailClientNames = { web: 'Gmail', apple_mail: 'Mail', mimestream: 'Mimestream' };

// Percent-encoded, brackets and parentheses included (a bare parenthesis would end a Markdown link early); `@` stays, as the apps write it.
const encode = (value) => encodeURIComponent(value).replace(/[()]/g, (char) => (char === '(' ? '%28' : '%29')).replace(/%40/g, '@');

/**
 * The address that opens a conversation: `{ client, url }`. `?authuser=` picks the right account when several are signed in (`/u/<address>/` is a
 * 404). The mail apps find a message by its Message-ID header, so without one the link opens Gmail, and `client` says so.
 */
export function emailLink({ client = defaultEmailClient, account, threadId, messageId = null }) {
  const id = String(messageId || '').trim().replace(/^<|>$/g, '');
  if (client === 'apple_mail' && id) return { client, url: `message://${encode(`<${id}>`)}` };
  if (client === 'mimestream' && id && account) return { client, url: `https://links.mimestream.com/g/${encode(account)}/thread/${encode(threadId)}?mid=${encode(`<${id}>`)}` };
  return { client: 'web', url: `https://mail.google.com/mail/${account ? `?authuser=${encodeURIComponent(account)}` : ''}#all/${threadId}` };
}

/** The Message-ID of a conversation's latest message that has one (a thread as `gmail.getThread` reads it), or null. */
export const newestMessageId = (thread) => thread.thread?.findLast((message) => message.message_id)?.message_id ?? null;
