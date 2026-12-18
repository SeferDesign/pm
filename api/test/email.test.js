// SDC-246: email on Needs Me. Gmail is read when the page loads and never saved; archive and reply are done at Gmail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { encryptToken } from '../src/accounts.js';
import { clearEmailCache } from '../src/email.js';
import { bodyText, defaultEmailQuery, gmailScope, hasGmailScope, htmlToText, listInbox, normalizeThread, parseAddress, parseAddresses, replyMime, replyRecipients } from '../src/gmail.js';
import { applySnoozes, isDay } from '../src/email-snoozes.js';
import { MemoryStore } from '../test-support/memory-store.js';

const key = 'k';
const auth = { authorization: 'Bearer t' };
const oauth = { github: {}, clickup: {}, linear: {}, google: {}, biz: {}, tokenKey: key, appUrl: 'https://pm.loc:9543' };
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
  assert.match(seen[1], /format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date/);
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
    if (gmailApi) return gmailApi(url, options, reply);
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

test('email is off until chosen, then Needs Me shows the inbox as its own section, and only then', async () => {
  const { send, calls } = await setup();
  assert.equal((await send('GET', '/preferences')).json().include_email, false);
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

test('an empty inbox search says what was searched, and threads that cannot be read say why', async () => {
  const empty = await setup({ gmailApi: async (url, options, reply) => reply(url.includes('/threads?') ? {} : {}) });
  await empty.send('PATCH', '/preferences', { include_email: true });
  assert.match((await empty.send('GET', '/attention?today=2026-12-14')).json().email_notice, /No conversations in me@example.com match the search "in:inbox/);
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
