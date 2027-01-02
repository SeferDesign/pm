// SDC-246: email on Needs Me. Gmail is read when the page loads and never saved; archive and reply are done at Gmail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { clearEmailCache } from '../src/email.js';
import { attachmentsOf, bodyText, threadSenders, defaultEmailQuery, docCommentQuery, gmailScope, hasGmailScope, htmlToText, listInbox, normalizeThread, parseAddress, parseAddresses, replyMime, replyRecipients } from '../src/gmail.js';
import { applySnoozes, isDay } from '../src/email-snoozes.js';
import { bizAddresses, brandOf, peopleOf, suggestClients } from '../src/email-clients.js';
import { freshText } from '../src/email-text.js';
import { taskDraft } from '../src/routes/email.js';
import { emailLink } from '../src/email-links.js';
import { replyIn } from '../src/email-replies.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'k';
const auth = { authorization: 'Bearer t' };
const oauth = { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: key, appUrl: 'https://pm.localhost' };
const b64 = (text) => Buffer.from(text).toString('base64url');
const message = (id, { from, subject = 'Hello', labels = ['INBOX'], at = 1_700_000_000_000, snippet = 'Hi there', extra = [] } = {}) => ({
  id, labelIds: labels, snippet, internalDate: String(at),
  payload: { headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }, ...extra] }
});
const threadOf = (id, ...messages) => ({ id, messages });

test('addresses are read with or without a name, and a list keeps commas inside quotes', () => {
  assert.deepEqual(parseAddress('"Lee, Dana" <dana@example.com>'), { name: 'Lee, Dana', email: 'dana@example.com' });
  assert.deepEqual(parseAddress('dana@example.com'), { name: null, email: 'dana@example.com' });
  assert.deepEqual(parseAddresses('"Lee, Dana" <dana@example.com>, sam@example.com').map((address) => address.email), ['dana@example.com', 'sam@example.com']);
});

test('only an account that granted Gmail can read mail', () => {
  assert.equal(hasGmailScope(`openid ${gmailScope}`), true);
  assert.equal(hasGmailScope('openid https://www.googleapis.com/auth/calendar'), false);
  assert.equal(hasGmailScope(null), false);
});

test('a message body is its plain text, else its HTML as text, and never HTML', () => {
  const plain = { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: b64('<b>x</b>') } }, { mimeType: 'text/plain', body: { data: b64('Hello\r\nthere') } }] };
  assert.equal(bodyText(plain), 'Hello\nthere');
  const html = { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: b64('<style>p{}</style><p>Hi <a href="x">Dana</a></p><script>bad()</script><p>Bye &amp; thanks</p><img src="https://track.example/p.gif">') } }] };
  assert.equal(bodyText(html), 'Hi Dana\nBye & thanks');
  assert.equal(htmlToText('<p>a</p><p>b</p>'), 'a\nb');
});

test('the inbox lists conversations newest first, leaving out ones you spoke last in', async () => {
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    const reply = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('/threads?')) return reply({ threads: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
    if (url.includes('/threads/a')) return reply(threadOf('a', message('1', { from: 'Dana <dana@example.com>', subject: 'Invoice', labels: ['INBOX', 'UNREAD'], at: 1000, snippet: 'Can you check it&#39;s right?' })));
    if (url.includes('/threads/b')) return reply(threadOf('b', message('2', { from: 'Sam <sam@example.com>', subject: 'Lunch', at: 5000 }), message('3', { from: 'me@example.com', labels: ['SENT'], at: 6000 })));
    return reply(threadOf('c', message('4', { from: 'Kai <kai@example.com>', subject: 'Site', at: 3000 })));
  };
  const rows = await listInbox('tok', { fetch, account: { accountId: 7, label: 'me@example.com' } });
  assert.deepEqual(rows.map((row) => [row.id, row.subject, row.from_name, row.unread, row.account_id]), [['c', 'Site', 'Kai', false, 7], ['a', 'Invoice', 'Dana', true, 7]]);
  assert.equal(rows[1].snippet, "Can you check it's right?");
  assert.match(seen[0], /q=in%3Ainbox\+-category%3Apromotions\+-category%3Asocial\+-category%3Aupdates\+-category%3Aforums\+-category%3Apurchases/);
  assert.match(seen[2], /format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date/);
});

test('the default search also takes document comments, which Gmail files under Updates; your own search is left alone', async () => {
  const asked = [];
  const fetch = async (url) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes('/threads?')) {
      const q = new URL(url).searchParams.get('q');
      asked.push(q);
      return reply({ threads: q === docCommentQuery ? [{ id: 'doc' }, { id: 'a' }] : [{ id: 'a' }] });
    }
    const id = url.includes('/threads/doc') ? 'doc' : 'a';
    return reply(threadOf(id, message(id, { from: 'Dana <dana@example.com>', at: id === 'doc' ? 2000 : 1000 })));
  };
  assert.deepEqual((await listInbox('tok', { fetch })).map((row) => row.id), ['doc', 'a']);
  assert.deepEqual(asked.sort(), [defaultEmailQuery, docCommentQuery].sort());
  asked.length = 0;
  await listInbox('tok', { fetch, query: 'is:unread' });
  assert.deepEqual(asked, ['is:unread']);
});

test('a reply goes to the sender, or to everyone but you, in the same conversation', () => {
  const last = { from_name: 'Dana', from_email: 'dana@example.com', reply_to: null, to: [{ name: null, email: 'me@example.com' }, { name: null, email: 'sam@example.com' }], cc: [{ name: null, email: 'kai@example.com' }] };
  assert.deepEqual(replyRecipients(last, { self: 'ME@example.com' }), { to: [{ name: 'Dana', email: 'dana@example.com' }], cc: [] });
  assert.deepEqual(replyRecipients(last, { self: 'me@example.com', all: true }).cc.map((address) => address.email), ['sam@example.com', 'kai@example.com']);
  const raw = Buffer.from(replyMime({ from: 'me@example.com', to: [{ name: 'Dana\r\nBcc: x@example.com', email: 'dana@example.com' }], subject: 'Invoice ✓', body: 'Thanks.\nSee you', inReplyTo: '<1@mail>', references: '<0@mail>' }), 'base64url').toString();
  const [head, body] = raw.split('\r\n\r\n');
  assert.match(head, /^To: "Dana Bcc: x@example.com" <dana@example.com>$/m);
  assert.doesNotMatch(head, /^Bcc:/m);
  assert.match(head, /^Subject: =\?UTF-8\?B\?/m);
  assert.match(head, /^In-Reply-To: <1@mail>$/m);
  assert.match(head, /^References: <0@mail> <1@mail>$/m);
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString(), 'Thanks.\r\nSee you');
  assert.match(Buffer.from(replyMime({ to: [{ email: 'a@example.com' }], subject: 'Re: Hi', body: 'x' }), 'base64url').toString(), /^Subject: Re: Hi$/m);
});

async function setup({ scopes = `openid ${gmailScope}`, gmailApi } = {}) {
  clearEmailCache();
  const store = new MemoryStore();
  await store.saveAccount({ provider: 'google', external_id: 'g1', login: 'me@example.com', token_encrypted: encryptToken('gtok', key), scopes });
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body && JSON.parse(options.body) });
    const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (gmailApi) { const answer = await gmailApi(url, options, reply); if (answer !== undefined) return answer; }
    if (url.includes('/threads?')) return reply({ threads: [{ id: 't1' }] });
    if (url.includes('/threads/t1/modify') || url.includes('/threads/t1/trash')) return reply({ id: 't1' });
    if (url.includes('/threads/t1') && url.includes('format=full')) {
      return reply({ id: 't1', messages: [{ ...message('m1', { from: 'Dana <dana@example.com>', subject: 'Invoice', extra: [{ name: 'Message-ID', value: '<m1@mail>' }, { name: 'To', value: 'me@example.com' }] }), payload: { mimeType: 'text/plain', body: { data: b64('Is it right?') }, headers: [{ name: 'From', value: 'Dana <dana@example.com>' }, { name: 'Subject', value: 'Invoice' }, { name: 'Message-ID', value: '<m1@mail>' }, { name: 'To', value: 'me@example.com' }] } }] });
    }
    if (url.includes('/threads/t1')) return reply(threadOf('t1', message('m1', { from: 'Dana <dana@example.com>', subject: 'Invoice' })));
    if (url.endsWith('/messages/send')) return reply({ id: 'sent' });
    throw new Error(`unexpected ${url}`);
  };
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch });
  const send = (method, url, payload) => inject(app, { method, url: `/v1${url}`, headers: auth, payload });
  return { store, send, calls };
}

test('email is on until switched off, and Needs Me shows the inbox as its own section only while it is', async () => {
  const { send, calls } = await setup();
  assert.equal((await send('GET', '/preferences')).json().include_email, true);
  assert.equal((await send('PATCH', '/preferences', { include_email: false })).json().include_email, false);
  let page = (await send('GET', '/attention?today=2026-12-14')).json();
  assert.equal(page.sections.some((section) => section.key === 'email'), false);
  assert.equal(calls.length, 0);
  assert.equal((await send('PATCH', '/preferences', { include_email: 'yes' })).statusCode, 400);
  assert.equal((await send('PATCH', '/preferences', { include_email: true })).json().include_email, true);
  page = (await send('GET', '/attention?today=2026-12-14')).json();
  const section = page.sections.find((item) => item.key === 'email');
  assert.deepEqual([section.title, page.count], ['Email', 1]);
  assert.deepEqual([section.items[0].kind, section.items[0].email.subject, section.items[0].email.account_id], ['email', 'Invoice', 1]);
  // Kept for a minute: the count the sidebar asks for does not go back to Gmail.
  const before = calls.length;
  assert.equal((await send('GET', '/attention?today=2026-12-14&summary=true')).json().count, 1);
  assert.equal(calls.length, before);
  assert.equal((await send('PATCH', '/preferences', { email_query: 'is:unread' })).json().email_query, 'is:unread');
  assert.equal((await send('PATCH', '/preferences', { email_query: '  ' })).json().email_query, defaultEmailQuery);
});

test('an account connected before email says to connect it again, and nothing breaks', async () => {
  const { send, calls } = await setup({ scopes: 'openid https://www.googleapis.com/auth/calendar' });
  await send('PATCH', '/preferences', { include_email: true });
  const page = (await send('GET', '/attention?today=2026-12-14')).json();
  assert.match(page.email_notice, /Reconnect me@example.com/);
  assert.equal(page.sections.some((section) => section.key === 'email'), false);
  assert.equal(calls.length, 0);
  assert.equal((await send('POST', '/email/1/t1/archive')).statusCode, 409);
});

test('Gmail refusing is a notice on Needs Me, not an error', async () => {
  const { send } = await setup({ gmailApi: async (url, options, reply) => reply({ error: { message: 'Gmail API has not been used' } }, 403) });
  await send('PATCH', '/preferences', { include_email: true });
  const page = await send('GET', '/attention?today=2026-12-14');
  assert.equal(page.statusCode, 200);
  assert.match(page.json().email_notice, /Gmail API has not been used/);
});

test('opening a conversation reads it from Gmail; archiving takes it out of the inbox; neither is saved', async () => {
  const { send, calls } = await setup();
  const thread = (await send('GET', '/email/1/t1')).json();
  assert.deepEqual([thread.subject, thread.thread[0].text, thread.thread[0].from_email], ['Invoice', 'Is it right?', 'dana@example.com']);
  assert.equal((await send('GET', '/email/1/not%20a%20thread')).statusCode, 400);
  assert.equal((await send('GET', '/email/9/t1')).statusCode, 404);
  assert.equal((await send('POST', '/email/1/t1/archive')).statusCode, 200);
  const archive = calls.find((call) => call.url.includes('/modify'));
  assert.deepEqual([archive.method, archive.body], ['POST', { removeLabelIds: ['INBOX'] }]);
});

test('deleting moves the conversation to Trash, which Gmail empties after 30 days', async () => {
  const { send, calls } = await setup();
  assert.equal((await send('POST', '/email/1/t1/trash')).statusCode, 200);
  const trash = calls.find((call) => call.url.endsWith('/threads/t1/trash'));
  assert.equal(trash.method, 'POST');
  assert.equal(calls.some((call) => call.method === 'DELETE'), false);
  assert.equal((await send('POST', '/email/9/t1/trash')).statusCode, 404);
});

test('a reply is sent in the conversation and archives it unless told not to', async () => {
  const { send, calls } = await setup();
  assert.equal((await send('POST', '/email/1/t1/reply', { body: '  ' })).statusCode, 400);
  const sent = await send('POST', '/email/1/t1/reply', { body: 'Yes, it is.' });
  assert.deepEqual(sent.json().sent_to, ['dana@example.com']);
  const mail = calls.find((call) => call.url.endsWith('/messages/send'));
  assert.equal(mail.body.threadId, 't1');
  const raw = Buffer.from(mail.body.raw, 'base64url').toString();
  assert.match(raw, /^To: "Dana" <dana@example.com>$/m);
  assert.match(raw, /^Subject: Re: Invoice$/m);
  assert.match(raw, /^In-Reply-To: <m1@mail>$/m);
  assert.equal(calls.filter((call) => call.url.includes('/modify')).length, 1);
  await send('POST', '/email/1/t1/reply', { body: 'And again', archive: false });
  assert.equal(calls.filter((call) => call.url.includes('/modify')).length, 1);
});

test('Gmail saying 401 does not look like pm signing you out', async () => {
  const { send } = await setup({ gmailApi: async (url, options, reply) => reply({ error: { message: 'Invalid Credentials' } }, 401) });
  const answer = await send('GET', '/email/1/t1');
  assert.equal(answer.statusCode, 502);
});

test('an empty inbox search says nothing, and threads that cannot be read say why', async () => {
  const empty = await setup({ gmailApi: async (url, options, reply) => reply(url.includes('/threads?') ? {} : {}) });
  await empty.send('PATCH', '/preferences', { include_email: true });
  assert.equal((await empty.send('GET', '/attention?today=2026-12-14')).json().email_notice, null);
  const broken = await setup({ gmailApi: async (url, options, reply) => (url.includes('/threads?') ? reply({ threads: [{ id: 'a' }] }) : reply({ error: { message: 'Request had insufficient authentication scopes' } }, 403)) });
  await broken.send('PATCH', '/preferences', { include_email: true });
  assert.match((await broken.send('GET', '/attention?today=2026-12-14')).json().email_notice, /insufficient authentication scopes/);
});

test('a row and a message say who it is from, who it went to and who was copied, and when it was written', async () => {
  const headers = [{ name: 'To', value: 'Me <me@example.com>, "Lee, Sam" <sam@example.com>' }, { name: 'Cc', value: 'kai@example.com' }, { name: 'Date', value: 'Thu, 17 Dec 2026 15:42:00 +1100' }];
  const fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.includes('/threads?') ? { threads: [{ id: 'a' }] } : threadOf('a', message('1', { from: 'Dana <dana@example.com>', extra: headers }))) });
  const [row] = await listInbox('tok', { fetch, account: { accountId: 7, label: 'me@example.com' } });
  assert.deepEqual(row.to.map((address) => address.email), ['me@example.com', 'sam@example.com']);
  assert.deepEqual(row.cc.map((address) => address.email), ['kai@example.com']);
  assert.equal(row.sent_at, '2026-12-17T04:42:00.000Z');
  assert.equal(row.at, new Date(1_700_000_000_000).toISOString());
  const none = normalizeThread(threadOf('b', message('2', { from: 'x@example.com', extra: [{ name: 'Date', value: 'not a date' }] })));
  assert.deepEqual([none.to, none.cc, none.sent_at], [[], [], null]);
});

test('the day a snooze ends is a real day', () => {
  assert.equal(isDay('2026-12-20'), true);
  assert.equal(isDay('2026-02-30'), false);
  assert.equal(isDay('tomorrow'), false);
  assert.equal(isDay(null), false);
});

test('a snoozed conversation is asleep until its day, wakes when someone writes, and says when its snooze has ended', () => {
  const thread = (id, at) => ({ id, account_id: 1, at: new Date(at).toISOString() });
  const snoozes = { '1:a': { until: '2026-12-20', since: 5000 }, '1:b': { until: '2026-12-20', since: 5000 }, '1:c': { until: '2026-12-14', since: 5000 } };
  const { awake, asleep } = applySnoozes([thread('a', 1000), thread('b', 9000), thread('c', 1000), thread('d', 1000)], snoozes, '2026-12-15');
  assert.deepEqual(asleep.map((item) => [item.id, item.snoozed_until]), [['a', '2026-12-20']]);
  // b has a newer message; c's day has passed (and says so); d was never snoozed.
  assert.deepEqual(awake.map((item) => [item.id, item.woke ?? false]), [['b', false], ['c', true], ['d', false]]);
  assert.equal(applySnoozes([thread('a', 1000)], snoozes, '2026-12-20').awake[0].woke, true);
});

test('snoozing takes a conversation off Needs Me until its day, in pm only, and waking brings it back', async () => {
  const { send, calls } = await setup();
  await send('PATCH', '/preferences', { include_email: true });
  assert.equal((await send('POST', '/email/1/t1/snooze', { until: 'tomorrow' })).statusCode, 400);
  assert.equal((await send('POST', '/email/1/t1/snooze', { until: '2099-01-01' })).statusCode, 400);
  assert.equal((await send('POST', '/email/9/t1/snooze', { until: '2026-12-20' })).statusCode, 404);
  const mail = calls.length;
  assert.equal((await send('POST', '/email/1/t1/snooze', { until: '2026-12-20' })).statusCode, 200);
  assert.equal(calls.length, mail, 'nothing is changed at Gmail');
  let page = (await send('GET', '/attention?today=2026-12-14')).json();
  assert.equal(page.sections.some((section) => section.key === 'email'), false);
  assert.equal(page.count, 0);
  assert.deepEqual(page.email_snoozed.map((email) => [email.id, email.subject, email.snoozed_until]), [['t1', 'Invoice', '2026-12-20']]);
  assert.equal((await send('GET', '/attention?today=2026-12-14&summary=true')).json().count, 0);
  // Its day comes: back on the list, saying so.
  page = (await send('GET', '/attention?today=2026-12-20')).json();
  const email = page.sections.find((section) => section.key === 'email').items[0].email;
  assert.deepEqual([email.woke, email.snoozed_until, page.email_snoozed], [true, '2026-12-20', []]);
  // Waking now, whatever the day.
  await send('POST', '/email/1/t1/snooze', { until: '2026-12-20' });
  assert.equal((await send('POST', '/email/1/t1/snooze', { until: null })).statusCode, 200);
  page = (await send('GET', '/attention?today=2026-12-14')).json();
  assert.deepEqual([page.count, page.email_snoozed], [1, []]);
});

test('archiving, deleting or answering a snoozed conversation forgets the snooze', async () => {
  const { send, store } = await setup();
  await send('PATCH', '/preferences', { include_email: true });
  for (const action of [['POST', '/email/1/t1/archive'], ['POST', '/email/1/t1/trash'], ['POST', '/email/1/t1/reply', { body: 'Yes' }]]) {
    await send('POST', '/email/1/t1/snooze', { until: '2026-12-20' });
    await send(...action);
    assert.deepEqual(Object.keys(JSON.parse((await store.getSetting('email_snoozes')) || '{}')), []);
  }
});

test('an opened conversation says who a reply goes to, and who a reply to all adds', async () => {
  const { send } = await setup();
  const thread = (await send('GET', '/email/1/t1')).json();
  assert.deepEqual(thread.reply.to.map((address) => address.email), ['dana@example.com']);
  assert.deepEqual([thread.reply.cc, thread.reply_all.cc], [[], []]);
  assert.deepEqual([thread.thread[0].to.map((address) => address.email), thread.thread[0].cc, thread.thread[0].sent_at], [['me@example.com'], [], null]);
});

const harbor = { id: 1, slug: 'harbor-pine', name: 'Harbor & Pine Co.', biz_client_id: 'b1' };
const lumen = { id: 2, slug: 'lumen-health', name: 'Lumen Health', biz_client_id: 'b2' };
const northwind = { id: 3, slug: 'northwind-studio', name: 'Northwind Studio', biz_client_id: null };

test('a client is suggested for an email by the addresses Biz lists, then by who you linked before, then by domain, then by name', () => {
  const people = (...emails) => emails.map((email) => ({ email, name: null }));
  const biz = [{ id: 'b1', name: 'Harbor & Pine', email: 'Dana@HarborPine.example' }, { id: 'b2', name: 'Lumen Health', email: 'accounts@lumen.example; it@lumen.example' }];
  const pick = (input) => suggestClients({ clients: [harbor, lumen, northwind], biz, history: [], ...input }).map((item) => [item.client.slug, item.how]);
  assert.deepEqual(pick({ people: people('dana@harborpine.example', 'sam@lumen.example') }).slice(0, 2), [['harbor-pine', 'bizAddress'], ['lumen-health', 'bizDomain']]);
  assert.deepEqual(pick({ people: people('kai@harborpine.example') }), [['harbor-pine', 'bizDomain']]);
  assert.deepEqual(pick({ people: people('kai@lumen.example') }), [['lumen-health', 'bizDomain']]);
  // A mail provider says nothing; an address that is listed still does.
  assert.deepEqual(pick({ people: people('somebody@gmail.com') }), []);
  assert.deepEqual(pick({ people: people('somebody@gmail.com'), biz: [{ id: 'b1', name: 'H', email: 'somebody@gmail.com' }] }), [['harbor-pine', 'bizAddress']]);
  // Without Biz: a client's own name in the domain, and what was linked before (an address beats a domain).
  assert.deepEqual(pick({ people: people('x@northwind.com.au'), biz: [] }), [['northwind-studio', 'name']]);
  const history = [{ client_id: 3, people: ['rae@gmail.com'] }, { client_id: 2, people: ['pat@other.example'] }];
  assert.deepEqual(pick({ people: people('rae@gmail.com'), biz: [], history }), [['northwind-studio', 'historyAddress']]);
  assert.deepEqual(pick({ people: people('lee@other.example'), biz: [], history }), [['lumen-health', 'historyDomain']]);
  // The surest reason wins when several people point at different clients.
  assert.equal(pick({ people: people('kai@lumen.example', 'dana@harborpine.example') })[0][0], 'harbor-pine');
  assert.match(suggestClients({ people: people('dana@harborpine.example'), clients: [harbor], biz })[0].reason, /^Biz lists dana@harborpine.example for Harbor & Pine Co\.$/);
});

test('the name in a domain, the addresses in a Biz client, and the people on a conversation', () => {
  assert.deepEqual([brandOf('mail.acme.co.uk'), brandOf('acme.com'), brandOf('localhost')], ['acme', 'acme', null]);
  assert.deepEqual(bizAddresses({ email: 'A@x.com, b@x.com', contacts: [{ email: 'c@y.com' }, {}], billing_email: 'a@x.com' }), ['a@x.com', 'b@x.com', 'c@y.com']);
  const messages = [{ from_name: 'Dana', from_email: 'Dana@x.com', to: [{ name: null, email: 'ME@x.com' }, { name: 'Sam', email: 'sam@x.com' }], cc: [] }, { from_name: 'Sam', from_email: 'sam@x.com', to: [], cc: [{ name: null, email: 'kai@x.com' }] }];
  assert.deepEqual(peopleOf(messages, 'me@x.com'), [{ email: 'dana@x.com', name: 'Dana' }, { email: 'sam@x.com', name: 'Sam' }, { email: 'kai@x.com', name: null }]);
});

test('a task made from an email starts with its subject, who it is from, a Gmail link, and the client its addresses point to', async () => {
  const { send, store } = await setup({ gmailApi: async (url, options, reply) => (url.endsWith('/v1/clients') ? reply([{ id: 'b9', name: 'Example Org', email: 'billing@example.com' }]) : undefined) });
  const client = await store.createClient({ slug: 'example-org', name: 'Example Org', biz_client_id: 'b9', status: 'active' });
  await store.createClient({ slug: 'other', name: 'Other Co', status: 'active' });
  await store.saveAccount({ provider: 'biz', external_id: 'biz1', login: 'me', token_encrypted: encryptToken('btok', key), scopes: null });
  const draft = (await send('GET', '/email/1/t1/task')).json();
  assert.equal(draft.title, 'Invoice');
  assert.match(draft.body, /^\*\*From:\*\* Dana <dana@example.com>/);
  assert.match(draft.body, /\*\*To:\*\* me/);
  assert.match(draft.body, /> Is it right\?/);
  assert.match(draft.body, /\[Open in Gmail\]\(https:\/\/mail\.google\.com\/mail\/\?authuser=me%40example\.com#all\/t1\)/);
  assert.deepEqual([draft.client.slug, draft.client.how, draft.client.reason], ['example-org', 'bizDomain', 'Example Org in Biz uses @example.com (billing@example.com)']);
  assert.equal(draft.alternatives.length, 0);
  assert.equal(client.slug, 'example-org');
  assert.equal((await send('GET', '/email/9/t1/task')).statusCode, 404);
});

test('without Biz, the client of a task an email was connected to is suggested for the next email from that person', async () => {
  const { send, store } = await setup();
  const client = await store.createClient({ slug: 'acme', name: 'Acme Studio', status: 'active' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site', status: 'active' });
  const task = await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'github', scope: 'a/b', external_id: 'a/b#1', kind: 'issue', title: 'Fix invoice', state: 'open', status: 'open' }, { quiet: true });
  assert.equal((await send('GET', '/email/1/t1/task')).json().client, null);
  assert.equal((await send('POST', '/email/1/t1/tasks', {})).statusCode, 400);
  assert.equal((await send('POST', '/email/1/t1/tasks', { task_id: 999 })).statusCode, 404);
  const linked = (await send('POST', '/email/1/t1/tasks', { task_id: task.id })).json();
  assert.deepEqual(linked.tasks.map((item) => [item.id, item.title, item.client]), [[task.id, 'Fix invoice', 'Acme Studio']]);
  assert.deepEqual((await store.listTaskEmails(task.id)).map((row) => [row.thread_id, row.subject, row.from_email, row.people]), [['t1', 'Invoice', 'dana@example.com', ['dana@example.com']]]);
  assert.equal((await send('GET', '/email/1/t1')).json().tasks.length, 1);
  assert.deepEqual((await send('GET', `/tasks/${task.id}`)).json().emails.map((row) => [row.subject, row.account_label]), [['Invoice', 'me@example.com']]);
  const next = (await send('GET', '/email/1/t1/task')).json();
  assert.deepEqual([next.client.slug, next.client.how], ['acme', 'historyAddress']);
  assert.equal((await send('DELETE', '/email/1/t1/tasks/999')).statusCode, 404);
  assert.deepEqual((await send('DELETE', `/email/1/t1/tasks/${task.id}`)).json().tasks, []);
});

test('the fresh text of a message leaves out what it quotes', () => {
  assert.equal(freshText('Thanks, done.\n\nOn Tue, Dec 1, Dana wrote:\n> Is it right?'), 'Thanks, done.');
  assert.equal(freshText('Yes.\n> old\nBut also this'), 'Yes.\nBut also this');
  assert.equal(freshText('a '.repeat(600), { limit: 100 }).endsWith('…'), true);
});

test('a conversation snoozed to a time of day is asleep until that moment, even on its day', () => {
  const thread = { id: 'a', account_id: 1, at: new Date(1000).toISOString() };
  const at = Date.UTC(2026, 11, 20, 18, 0);
  const snoozes = { '1:a': { until: '2026-12-20', at, since: 5000 } };
  const before = applySnoozes([thread], snoozes, '2026-12-20', at - 60_000);
  assert.deepEqual(before.asleep.map((item) => [item.id, item.snoozed_until, item.snoozed_at]), [['a', '2026-12-20', '2026-12-20T18:00:00.000Z']]);
  assert.equal(applySnoozes([thread], snoozes, '2026-12-20', at).awake[0].woke, true);
});

test('the count the sidebar asks for never waits on Gmail: it counts the mail read last, and a read starts behind it', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { send, calls } = await setup({ gmailApi: async (url) => { if (url.includes('/threads?')) await gate; return undefined; } });
  await send('PATCH', '/preferences', { include_email: true });
  // Gmail is stuck: the count still answers at once (nothing read yet, so nothing counted), where the page itself would wait.
  assert.equal((await send('GET', '/attention?today=2026-12-14&summary=true')).json().count, 0);
  assert.ok(calls.some((call) => call.url.includes('/threads?')), 'a read started behind it');
  release();
  await new Promise((resolve) => { setTimeout(resolve, 20); });
  assert.equal((await send('GET', '/attention?today=2026-12-14&summary=true')).json().count, 1);
});

test('the fresh text of a message leaves out earlier messages and the signature, and keeps what merely looks like them', () => {
  // Gmail's attribution wrapped onto two lines, and Outlook's repeated headers.
  assert.equal(freshText('Sounds good.\n\nOn Tue, Dec 1, 2026 at 3:00 PM Dana Lee <dana@example.com>\nwrote:\nIs it right?'), 'Sounds good.');
  assert.equal(freshText('Sounds good.\n\n________________________________\nFrom: Dana\nSent: Tuesday\nSubject: Hi'), 'Sounds good.');
  assert.equal(freshText('Sounds good.\n\nFrom: Dana <dana@example.com>\nSent: Tuesday\nTo: me\n\nOld'), 'Sounds good.');
  assert.equal(freshText('Two options.\n\nFrom: the header, or the footer?'), 'Two options.\n\nFrom: the header, or the footer?');
  // Signatures: the delimiter, a sign-off with what hangs under it, the sender's name over their details, a phone's footer.
  assert.equal(freshText('Can you look?\n\n-- \nDana Lee\n555 123 4567'), 'Can you look?');
  assert.equal(freshText('Can you look?\n\nBest regards,\nDana Lee\nDirector, Example Co\n+1 (555) 123-4567'), 'Can you look?');
  assert.equal(freshText('Can you look?\n\nDana Lee\nDirector | Example Co\nwww.example.com', { name: 'Dana Lee' }), 'Can you look?');
  assert.equal(freshText('Yes.\n\nSent from my iPhone'), 'Yes.');
  assert.equal(freshText('Thanks,\n\nand could you also send the file?'), 'Thanks,\n\nand could you also send the file?');
  assert.equal(freshText('Thanks!'), 'Thanks!');
  // A bare forward keeps what was forwarded, without its headers.
  assert.equal(freshText('---------- Forwarded message ---------\nFrom: Sam\nDate: Tue\nSubject: Files\nTo: Dana\n\nHere are the files.'), 'Here are the files.');
});

test('a task made from an email has compact headers', () => {
  const { body } = taskDraft({ id: 't9', subject: 'Re: Header', from_name: 'Dana Lee', thread: [{ from_name: 'Dana Lee', from_email: 'dana@example.com', to: [{ name: null, email: 'me@example.com' }, { name: 'Sam', email: 'sam@example.com' }], cc: [{ name: null, email: 'kai@example.com' }], sent_at: '2026-12-01T10:00:00Z', text: 'Please fix it.\n\nThanks,\nDana' }] }, { label: 'me@example.com' });
  assert.equal(body, '**From:** Dana Lee <dana@example.com>  \n**To:** me, Sam  \n**Cc:** kai@example.com  \n**Subject:** Re: Header\n\n> Please fix it.\n\n[Open in Gmail](https://mail.google.com/mail/?authuser=me%40example.com#all/t9)');
});

test('an email link opens Gmail for the right account, or the chosen mail app by Message-ID', () => {
  const at = { account: 'me@example.com', threadId: 't1', messageId: '<a+b(1)@mail.example.com>' };
  assert.deepEqual(emailLink(at), { client: 'web', url: 'https://mail.google.com/mail/?authuser=me%40example.com#all/t1' });
  assert.equal(emailLink({ ...at, client: 'apple_mail' }).url, 'message://%3Ca%2Bb%281%29@mail.example.com%3E');
  assert.equal(emailLink({ ...at, client: 'mimestream' }).url, 'https://links.mimestream.com/g/me@example.com/thread/t1?mid=%3Ca%2Bb%281%29@mail.example.com%3E');
  assert.equal(emailLink({ ...at, client: 'mimestream', messageId: null }).client, 'web');
});

test('a connected email opens in the app chosen for its account, reading a missing Message-ID from Gmail once', async () => {
  const { send, store } = await setup({ gmailApi: async (url, options, reply) => (url.includes('/threads/t1') ? reply(threadOf('t1', message('1', { from: 'Dana <dana@example.com>', subject: 'Invoice', extra: [{ name: 'Message-ID', value: '<one@mail.example.com>' }] }))) : undefined) });
  const client = await store.createClient({ slug: 'acme', name: 'Acme Studio', status: 'active' });
  const task = await store.upsertTask({ client_id: client.id, source: 'github', scope: 'a/b', external_id: 'a/b#1', kind: 'issue', title: 'Fix invoice', state: 'open', status: 'open' }, { quiet: true });
  await store.linkTaskEmail(task.id, { accountId: 1, threadId: 't1', subject: 'Invoice' });
  const shown = async () => (await send('GET', `/tasks/${task.id}`)).json().emails.map((email) => [email.opens_in, email.url]);
  assert.deepEqual(await shown(), [['web', 'https://mail.google.com/mail/?authuser=me%40example.com#all/t1']]);
  assert.equal((await send('PATCH', '/preferences', { google_accounts: { 1: { email_client: 'outlook' } } })).statusCode, 400);
  assert.equal((await send('PATCH', '/preferences', { google_accounts: { 1: { email_client: 'apple_mail' } } })).json().google_accounts[0].email_client, 'apple_mail');
  assert.deepEqual(await shown(), [['apple_mail', 'message://%3Cone@mail.example.com%3E']]);
  assert.equal((await store.listTaskEmails(task.id))[0].message_id, '<one@mail.example.com>');
  assert.match((await send('GET', '/email/1/t1/task')).json().body, /\[Open in Mail\]\(message:\/\/%3Cone@mail\.example\.com%3E\)/);
});

test('a message lists its attached files by name, leaving out signature logos (SDC-336)', () => {
  const part = (filename, mimeType, size, headers = []) => ({ filename, mimeType, headers, body: { size, attachmentId: 'x' } });
  const payload = { mimeType: 'multipart/mixed', parts: [
    { mimeType: 'multipart/related', parts: [
      { mimeType: 'text/html', body: { data: b64('<img src="cid:logo@x"><img src="cid:shot@x">') } },
      part('logo.png', 'image/png', 4_000, [{ name: 'Content-ID', value: '<logo@x>' }]),
      part('screenshot.png', 'image/png', 400_000, [{ name: 'Content-ID', value: '<shot@x>' }])
    ] },
    part('Proposal v2.pdf', 'application/pdf', 245_000),
    part('photo.jpg', 'image/jpeg', 9_000),
    part('smime.p7s', 'application/pkcs7-signature', 3_000)
  ] };
  assert.deepEqual(attachmentsOf(payload), [{ filename: 'screenshot.png', size: 400_000 }, { filename: 'Proposal v2.pdf', size: 245_000 }, { filename: 'photo.jpg', size: 9_000 }]);
  assert.deepEqual(attachmentsOf({ mimeType: 'text/plain', body: { data: b64('hi') } }), []);
});

test('an opened conversation says where a message with attachments opens (SDC-336)', async () => {
  const payload = { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'dana@example.com' }], parts: [{ filename: 'brief.pdf', mimeType: 'application/pdf', body: { size: 12, attachmentId: 'a1' } }] };
  const { send } = await setup({ gmailApi: async (url, options, reply) => (url.includes('format=full') ? reply(threadOf('t1', { ...message('m1', { from: 'dana@example.com' }), payload })) : undefined) });
  const [first] = (await send('GET', '/email/1/t1')).json().thread;
  assert.deepEqual([first.attachments, first.opens_in], [[{ filename: 'brief.pdf', size: 12 }], 'web']);
  assert.match(first.url, /^https:\/\/mail\.google\.com\/mail\/\?authuser=me%40example\.com#all\/t1$/);
});

test('a reply that went out is answered as sent even when archiving fails, so it is not sent twice', async () => {
  const { send } = await setup({ gmailApi: async (url, options, reply) => (url.includes('/modify') ? reply({ error: { message: 'Backend error' } }, 500) : undefined) });
  const sent = await send('POST', '/email/1/t1/reply', { body: 'Yes, it is.' });
  assert.equal(sent.statusCode, 200);
  assert.equal(sent.json().warning, 'Sent, but Gmail did not archive it');
});

test('a reply is someone from the conversation writing after the wait began, not an auto-reply, and not once you have written after', () => {
  const since = '2026-12-10T00:00:00Z';
  const at = (day) => Date.parse(`2026-12-${day}T12:00:00Z`);
  const from = (email, day, extra = {}) => ({ from_email: email, from_name: email, at: at(day), mine: false, automated: false, ...extra });
  const rules = { since, people: new Set(['dana@example.com']), own: new Set(['me@example.com']) };
  const dana = from('dana@example.com', 11);
  assert.equal(replyIn([dana], rules), dana);
  assert.equal(replyIn([dana, from('dana@example.com', 12, { automated: true }), from('stranger@example.com', 13)], rules), dana);
  assert.equal(replyIn([from('dana@example.com', '09')], rules), null);
  assert.equal(replyIn([from('stranger@example.com', 11)], rules), null);
  assert.equal(replyIn([dana, from('alias@example.com', 12, { mine: true })], rules), null);
  assert.equal(replyIn([dana, from('me@example.com', 12)], rules), null);
});

test('auto-replies, bounces, lists and invitation answers are marked as written by a program', async () => {
  const headers = [
    [], [['Auto-Submitted', 'no']], [['Auto-Submitted', 'auto-replied']], [['Precedence', 'bulk']], [['List-Id', '<news.example.com>']],
    [['X-Autoreply', 'yes']], [['Return-Path', '<>']], [['Subject', 'Out of Office: back Monday']], [['Subject', 'Automatic reply: Logos']], [['Subject', 'Accepted: Call']], [['Subject', 'Re: Outline']]
  ];
  const messages = headers.map((extra, index) => message(`m${index}`, { from: 'Dana <Dana@example.com>', subject: '', extra: extra.map(([name, value]) => ({ name, value })) }));
  for (const item of messages) item.payload.headers = item.payload.headers.filter((header) => header.name !== 'Subject' || header.value);
  messages.push(message('bounce', { from: 'MAILER-DAEMON@example.com' }), message('draft', { from: 'me@example.com', labels: ['DRAFT'] }));
  const fetch = async () => ({ ok: true, status: 200, json: async () => threadOf('t1', ...messages) });
  const senders = await threadSenders('tok', 't1', { fetch });
  assert.deepEqual(senders.map((item) => item.automated), [false, false, true, true, true, true, true, true, true, true, false, true]);
  assert.equal(senders[0].from_email, 'dana@example.com');
});

test('a reply by email to a waiting task moves it to New replies until Wait again, only for a request that may use email', async () => {
  const replied = Date.now() + 60_000;
  const { store, send, calls } = await setup({
    gmailApi: async (url, options, reply) => (url.includes('/threads/t1?') && url.includes('Auto-Submitted') ? reply(threadOf('t1', message('m2', { from: 'Dana <dana@example.com>', at: replied }))) : undefined)
  });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'site', name: 'Site' });
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'pm', scope: 'pm:1', external_id: 'SITE-1', seen_at: 'z', status: 'open', kind: 'task', state: 'open', title: 'New logo' });
  const task = store.tasks.at(-1);
  await store.updateTask(task.id, { hold: 'waiting', hold_status: 'open', hold_note: 'Dana', hold_since: new Date(Date.now() - 86_400_000).toISOString(), follow_up_on: '2099-01-01' });
  await store.linkTaskEmail(task.id, { accountId: 1, threadId: 't1', subject: 'Logo', fromEmail: 'dana@example.com', people: ['dana@example.com'] });
  const today = new Date().toISOString().slice(0, 10);
  const needs = async () => (await send('GET', `/attention?today=${today}`)).json().sections.find((section) => section.key === 'replies');

  // Email off: Gmail is not asked.
  await send('PATCH', '/preferences', { include_email: false });
  assert.equal(await needs(), undefined);
  assert.equal(calls.length, 0);

  await send('PATCH', '/preferences', { include_email: true });
  const [item] = (await needs()).items;
  assert.deepEqual([item.task.id, item.task.new_reply, item.task.email_reply.from_name], [task.id, true, 'Dana']);
  assert.equal(item.task.email_reply.url, 'https://mail.google.com/mail/?authuser=me%40example.com#all/t1');
  const detail = (await send('GET', `/tasks/${task.id}`)).json();
  assert.deepEqual([detail.new_reply, detail.emails[0].reply_from], [true, 'Dana']);
  assert.equal((await send('GET', '/tasks?hold=waiting')).json()[0].email_reply.from_name, 'Dana');
  // Nothing is written: the task still waits.
  assert.equal(store.tasks.at(-1).hold, 'waiting');
  assert.equal(store.tasks.at(-1).last_comment_at, undefined);

  // A connection without Email learns nothing of it.
  store.users.push({ id: 1, email: 'owner@example.test' });
  await store.createApiKey(1, { label: 'writer', key: 'writer', scope: 'read write' });
  await store.createApiKey(1, { label: 'full', key: 'full' });
  await store.setSetting('preferences_user_1', JSON.stringify({ include_email: true }));
  const app = createApp({ store, apiAccessToken: 't', settings: { tokenKey: key }, sync: async () => ({}), oauth, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  const as = async (token, url) => (await inject(app, { method: 'GET', url: `/v1${url}`, headers: { authorization: `Bearer ${token}` } })).json();
  assert.equal((await as('full', `/tasks/${task.id}`)).new_reply, true);
  assert.equal((await as('writer', `/tasks/${task.id}`)).email_reply, undefined);
  assert.equal((await as('writer', '/tasks?hold=waiting'))[0].email_reply, undefined);
  assert.equal((await as('writer', `/attention?today=${today}`)).sections.some((section) => section.key === 'replies'), false);

  // Waiting again counts from now: the reply before it is no longer new.
  await store.updateTask(task.id, { hold_since: new Date(replied + 1000).toISOString() });
  assert.equal(await needs(), undefined);
});
