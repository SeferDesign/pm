// SDC-160: what a task's source says about its comments (how many, the newest, whether it was you) and being @-mentioned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { newReply } from '../src/db/store/shared.js';
import { clickupCommentsIn, clickupWebhookComment, fetchGithubMentions, fetchLinearMentions, tagsYou } from '../src/mentions.js';
import { createNotifier } from '../src/notifications/service.js';
import { markMine } from '../src/sources/comments.js';
import { mapIssue as jiraIssue } from '../src/sources/jira.js';
import { mapIssue as linearIssue } from '../src/sources/linear.js';
import { runSync } from '../src/sync.js';
import { MemoryStore } from '../test-support/memory-store.js';

const quiet = { log: () => {}, error: () => {}, warn: () => {}, info: () => {} };
const ok = (body, headers = {}) => ({ ok: true, status: 200, headers: { get: (name) => headers[name.toLowerCase()] ?? null }, json: async () => body });

test('a GitHub issue and a pull request say how many comments they have, and who wrote the last', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', github_repos: ['acme/web'], assigned_only: false });
  const fetch = async (url, init) => {
    if (url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob' });
    if (url.includes('/issues?')) {
      return ok([
        { number: 1, title: 'Footer', state: 'open', user: { login: 'dana' }, updated_at: '2026-12-08T09:00:00Z' },
        { number: 2, title: 'Header', state: 'open', user: { login: 'rob' }, updated_at: '2026-12-08T09:00:00Z' },
        { number: 3, title: 'Quiet', state: 'open', user: { login: 'rob' }, updated_at: '2026-12-08T09:00:00Z' }
      ]);
    }
    if (url.endsWith('/graphql')) {
      const query = JSON.parse(init.body).query;
      const data = {};
      if (query.includes('i1:')) data.i1 = { parent: null, comments: { totalCount: 4, nodes: [{ createdAt: '2026-12-08T08:30:00Z', author: { login: 'dana' } }] } };
      if (query.includes('i2:')) data.i2 = { parent: null, comments: { totalCount: 2, nodes: [{ createdAt: '2026-12-08T08:45:00Z', author: { login: 'rob' } }] } };
      if (query.includes('i3:')) data.i3 = { parent: null, comments: { totalCount: 0, nodes: [] } };
      return ok({ data: { repository: data } });
    }
    return ok([]);
  };
  await runSync(store, { sources: ['github'], settings: { githubToken: 'gh' }, fetch, now: new Date('2026-12-08T10:00:00Z') });
  const by = (number) => store.tasks.find((task) => task.external_id === `acme/web#${number}`);
  assert.deepEqual([by(1).author, by(1).comment_count, by(1).last_comment_by, by(1).last_comment_mine], ['dana', 4, 'dana', false]);
  assert.deepEqual([by(2).comment_count, by(2).last_comment_by, by(2).last_comment_mine], [2, 'rob', true]);
  assert.deepEqual([by(3).comment_count, by(3).last_comment_at, by(3).last_comment_by], [0, null, null]);
  assert.equal(by(1).comment_author_id, 'dana');
});

test('Linear and Jira say who opened an issue and what the newest comment is', () => {
  const linear = linearIssue({
    identifier: 'ENG-1', title: 'Fix', state: { type: 'started' }, creator: { displayName: 'dana' },
    comments: { nodes: [{ createdAt: '2026-12-08T09:00:00Z', user: { id: 'u9', displayName: 'sam' } }] }
  });
  assert.deepEqual([linear.author, linear.last_comment_at, linear.last_comment_by, linear.comment_author_id, linear.comment_count], ['dana', '2026-12-08T09:00:00Z', 'sam', 'u9', null]);
  assert.equal(linearIssue({ identifier: 'ENG-2', state: { type: 'backlog' } }).last_comment_at, null);

  const jira = jiraIssue({
    key: 'WEB-1', fields: {
      summary: 'Fix', status: { name: 'Open', statusCategory: { key: 'new' } }, reporter: { displayName: 'dana' },
      comment: { total: 2, comments: [{ created: '2026-12-07T09:00:00Z', author: { displayName: 'dana', accountId: 'a1' } }, { created: '2026-12-08T09:00:00Z', author: { displayName: 'sam', accountId: 'a2' } }] }
    }
  }, 'acme.atlassian.net');
  assert.deepEqual([jira.author, jira.comment_count, jira.last_comment_by, jira.comment_author_id], ['dana', 2, 'sam', 'a2']);
  // A list that holds fewer comments than there are does not know which is newest.
  const partial = jiraIssue({ key: 'WEB-2', fields: { summary: 'x', status: { name: 'Open' }, comment: { total: 80, comments: [{ created: '2026-12-01T09:00:00Z', author: { displayName: 'dana' } }] } } });
  assert.deepEqual([partial.comment_count, partial.last_comment_at], [80, null]);
});

test('your own comments are told from the others, and only when there is one to tell', async () => {
  const tasks = [{ last_comment_at: '2026-12-08T09:00:00Z', last_comment_by: 'Rob', comment_author_id: 'a1' }, { last_comment_at: '2026-12-08T09:00:00Z', last_comment_by: 'sam', comment_author_id: 'a2' }, { last_comment_at: null }, {}];
  await markMine(tasks, async () => ({ id: 'a1', login: 'rob' }));
  assert.deepEqual(tasks.map((task) => task.last_comment_mine), [true, false, false, undefined]);
  let asked = 0;
  await markMine([{ last_comment_at: null }], async () => { asked += 1; });
  assert.equal(asked, 0);
});

test('a waiting task has a new reply when someone else commented after it was marked waiting', () => {
  const waiting = { state: 'open', status: 'open', hold: 'waiting', hold_since: '2026-12-08 09:00:00', last_comment_at: '2026-12-08 12:00:00', last_comment_mine: 0 };
  assert.equal(newReply(waiting), true);
  assert.equal(newReply({ ...waiting, last_comment_mine: 1 }), false);
  assert.equal(newReply({ ...waiting, last_comment_at: '2026-12-08 08:00:00' }), false);
  assert.equal(newReply({ ...waiting, hold: null }), false);
  assert.equal(newReply({ ...waiting, last_comment_at: null }), false);
  assert.equal(newReply({ ...waiting, state: 'done' }), false);
  assert.equal(newReply({ ...waiting, hold_since: '2026-12-08T09:00:00.000Z', last_comment_at: '2026-12-08T12:00:00.000Z' }), true);
});

test('a task from an older source keeps the comment a webhook kept, and a newer comment replaces it', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const project = await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', clickup_targets: [{ kind: 'list', id: '55' }], assigned_only: false });
  await store.upsertTask({ client_id: client.id, project_id: project.id, source: 'clickup', scope: `clickup:project:${project.id}`, external_id: 'cu1', title: 'Copy', status: 'open', state: 'open', seen_at: '2026-12-08T10:00:00Z' });
  assert.equal((await store.recordComment('clickup', 'cu1', { at: '2026-12-08T11:00:00Z', by: 'dana' })).newer, true);
  assert.equal((await store.recordComment('clickup', 'cu1', { at: '2026-12-08T10:00:00Z', by: 'sam' })).newer, false);
  assert.equal(await store.recordComment('clickup', 'nope', { at: '2026-12-08T11:00:00Z' }), null);
  const task = store.tasks[0];
  assert.deepEqual([task.last_comment_by, task.comment_count, task.last_comment_mine], ['dana', 1, false]);
});

// ------------------------------------------------------------------------------------------------------------- mentions

test('GitHub mentions come from the inbox, for followed repositories only, and are read once', async () => {
  const requests = [];
  const thread = (id, reason, repo, extra = {}) => ({
    id, unread: true, reason, updated_at: '2026-12-08T09:00:00Z', repository: { full_name: repo },
    subject: { title: 'Footer is broken', type: 'Issue', url: `https://api.github.com/repos/${repo}/issues/7`, latest_comment_url: `https://api.github.com/repos/${repo}/issues/comments/55` }, ...extra
  });
  const fetch = async (url, init) => {
    requests.push([url, init?.headers?.['If-Modified-Since']]);
    if (url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob' });
    if (url.includes('/notifications')) {
      return ok([thread('1', 'mention', 'acme/web'), thread('2', 'team_mention', 'acme/web', { subject: { title: 'Team ask', url: 'https://api.github.com/repos/acme/web/pulls/9', latest_comment_url: null } }),
        thread('3', 'assign', 'acme/web'), thread('4', 'mention', 'other/repo'), { ...thread('5', 'mention', 'acme/web'), unread: false }, { ...thread('6', 'mention', 'acme/web'), updated_at: '2026-10-01T00:00:00Z' }], { 'last-modified': 'Mon, 08 Dec 2026 09:00:00 GMT' });
    }
    if (url.endsWith('/issues/comments/55')) return ok({ html_url: 'https://github.com/acme/web/issues/7#issuecomment-55', user: { login: 'dana' }, body: 'Can you look at this, @rob?\n\n```\ncode\n```' });
    if (url.endsWith('/pulls/9')) return ok({ html_url: 'https://github.com/acme/web/pull/9', user: { login: 'sam' }, body: 'cc @acme/team' });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const credentials = [{ token: 'gh', label: 'GH' }];
  const first = await fetchGithubMentions(credentials, ['acme/web'], { fetch, now: Date.parse('2026-12-08T12:00:00Z') });
  assert.equal(first.checked, 1);
  assert.deepEqual(first.mentions.map((mention) => [mention.ref, mention.by, mention.team, mention.excerpt]), [
    ['acme/web#7', 'dana', false, 'Can you look at this, @rob?'],
    ['acme/web#9', 'sam', true, 'cc @acme/team']
  ]);
  assert.equal(first.mentions[0].url, 'https://github.com/acme/web/issues/7#issuecomment-55');
  assert.equal(first.modified.rob, 'Mon, 08 Dec 2026 09:00:00 GMT');

  // Asked again with the time it last answered: GitHub says nothing changed, and what was found is kept.
  let sent = null;
  const again = await fetchGithubMentions(credentials, ['acme/web'], {
    fetch: async (url, init) => {
      if (!url.includes('/notifications')) return fetch(url, init);
      sent = init.headers['If-Modified-Since'];
      return { ok: false, status: 304, headers: { get: () => null }, json: async () => ({}) };
    },
    since: first.modified, earlier: first.mentions, now: Date.parse('2026-12-08T12:00:00Z')
  });
  assert.deepEqual([again.checked, again.kept, again.mentions.length], [1, ['rob'], 0]);
  assert.equal(sent, 'Mon, 08 Dec 2026 09:00:00 GMT');
  assert.equal((await fetchGithubMentions(credentials, [], { fetch })).checked, 0);
});

test('Linear mentions are the unread ones in the teams and projects pm follows', async () => {
  const node = (id, type, team, extra = {}) => ({ id, type, createdAt: '2026-12-08T09:00:00Z', readAt: null, archivedAt: null, actor: { displayName: 'dana' }, issue: { identifier: `${team}-1`, title: 'Pricing', url: `https://linear.app/x/issue/${team}-1`, team: { key: team }, project: { slugId: 'zz' } }, comment: { body: '@rob thoughts?', url: `https://linear.app/x/issue/${team}-1#comment-1` }, ...extra });
  const fetch = async () => ok({ data: { notifications: { nodes: [node('n1', 'issueCommentMention', 'ENG'), node('n2', 'issueMention', 'OPS'), node('n3', 'issueAssignedToYou', 'ENG'), node('n4', 'issueMention', 'ENG', { readAt: '2026-12-08T09:30:00Z' }), node('n5', 'issueMention', 'XYZ', { issue: { identifier: 'XYZ-1', title: 'p', url: 'u', team: { key: 'XYZ' }, project: { slugId: 'p1' } } })] } } });
  const found = await fetchLinearMentions([{ token: 'lin_api_x', label: 'L' }], [{ kind: 'team', id: 'ENG' }, { kind: 'project', id: 'p1' }], { fetch, now: Date.parse('2026-12-08T12:00:00Z') });
  assert.deepEqual(found.mentions.map((mention) => [mention.ref, mention.by, mention.url]), [
    ['ENG-1', 'dana', 'https://linear.app/x/issue/ENG-1#comment-1'], ['XYZ-1', 'dana', 'https://linear.app/x/issue/XYZ-1#comment-1']
  ]);
  assert.equal((await fetchLinearMentions([{ token: 'x' }], [], { fetch })).checked, 0);
});

test('a ClickUp comment tags you by id or by @name, unless you wrote it', async () => {
  const body = (user, blocks, extra = {}) => ({
    event: 'taskCommentPosted', task_id: 'cu1', history_items: [{ id: 'h1', date: '1796720400000', user, comment: { id: 'c1', comment: blocks, text_content: blocks.map((block) => block.text).join(''), ...extra } }]
  });
  const tagged = body({ id: 5, username: 'dana' }, [{ text: 'Hi ' }, { type: 'tag', text: '@Rob', user: { id: 777, username: 'rob' } }, { text: ' can you check?' }]);
  assert.deepEqual(clickupCommentsIn(tagged).map((comment) => [comment.id, comment.by, comment.tagged]), [['c1', { id: '5', name: 'dana' }, ['777', 'rob']]]);
  const me = { id: 777, login: 'rob' };
  assert.equal(tagsYou(clickupCommentsIn(tagged)[0], me), true);
  assert.equal(tagsYou(clickupCommentsIn(body({ id: 5, username: 'dana' }, [{ text: 'ping @rob please' }]))[0], me), true);
  assert.equal(tagsYou(clickupCommentsIn(body({ id: 5, username: 'dana' }, [{ text: 'robert and @robin' }]))[0], me), false);
  assert.equal(tagsYou(clickupCommentsIn(body({ id: 5, username: 'dana' }, [{ text: 'no tag' }]))[0], null), false);

  const fetch = async (url) => (url.endsWith('/v2/user') ? ok({ user: { id: 777, username: 'rob' } }) : url.endsWith('/task/cu1') ? ok({ name: 'Pricing page', url: 'https://app.clickup.com/t/cu1' }) : ok({}));
  const credentials = [{ token: 'pk_1', label: 'CU' }];
  const heard = await clickupWebhookComment(tagged, { credentials, fetch });
  assert.equal(heard.mine, false);
  assert.deepEqual([heard.mention.title, heard.mention.by, heard.mention.url, heard.mention.key], ['Pricing page', 'dana', 'https://app.clickup.com/t/cu1', 'clickup:cu1:c1']);
  // The same comment written by you is yours, and tags nobody.
  const own = await clickupWebhookComment(body({ id: 777, username: 'rob' }, [{ text: 'note to @rob' }]), { credentials: [{ token: 'pk_1', label: 'CU2' }], fetch });
  assert.deepEqual([own.mine, own.mention], [true, null]);
  assert.equal(await clickupWebhookComment({ event: 'taskUpdated', task_id: 'cu1' }, { credentials, fetch }), null);
  // A webhook that carries no words: the task's newest comment is read.
  const bare = { event: 'taskCommentPosted', task_id: 'cu1', history_items: [{ id: 'h2', field: 'comment', date: '1796720400000', user: { id: 5, username: 'dana' } }] };
  const reading = async (url) => (url.endsWith('/comment') ? ok({ comments: [{ id: 'c9', date: '1796720400000', comment_text: 'hey @rob', user: { id: 5, username: 'dana' }, comment: [{ text: 'hey ' }, { type: 'tag', user: { id: 777, username: 'rob' } }] }] }) : fetch(url));
  assert.equal((await clickupWebhookComment(bare, { credentials, fetch: reading })).mention.excerpt, 'hey @rob');
});

test('the notifier lists mentions on Needs My Attention, records one notification each, and lets you dismiss them', async () => {
  const store = new MemoryStore();
  store.users.push({ id: 1, email: 'u@example.test', encrypted_password: 'x', otp_required_for_login: false });
  await store.createApiKey(1, { label: 'test', key: 'user-key-1' });
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'web', name: 'Web', github_repos: ['acme/web'], clickup_targets: [{ kind: 'list', id: '55' }], assigned_only: false });
  const task = { client_id: client.id, project_id: 1, source: 'clickup', scope: 'clickup:project:1', external_id: 'cu1', title: 'Pricing page', url: 'https://app.clickup.com/t/cu1', status: 'open', state: 'open', seen_at: '2026-12-08T10:00:00Z' };
  await store.upsertTask(task);
  let clock = new Date('2026-12-08T12:00:00Z');
  let inbox = [];
  const fetch = async (url) => {
    if (url === 'https://api.github.com/user') return ok({ id: 1, login: 'rob' });
    if (url.includes('/notifications')) return ok(inbox);
    if (url.endsWith('/comments/55')) return ok({ html_url: 'https://github.com/acme/web/issues/7#c55', user: { login: 'dana' }, body: 'ping @rob' });
    if (url.endsWith('/v2/user')) return ok({ user: { id: 777, username: 'rob' } });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const settings = { githubToken: 'gh', clickupToken: 'pk_1' };
  const notifier = createNotifier({ store, fetch, settings, sender: { configured: false }, now: () => clock, log: quiet });
  const app = createApp({ store, apiAccessToken: 't', settings, sync: async () => ({}), notifier });
  const attention = async () => (await inject(app, { url: '/v1/attention?today=2026-12-08', headers: { authorization: 'Bearer t' } })).json();
  const mentioned = (updated) => ({ id: '1', unread: true, reason: 'mention', updated_at: updated, repository: { full_name: 'acme/web' }, subject: { title: 'Footer', url: 'https://api.github.com/repos/acme/web/issues/7', latest_comment_url: 'https://api.github.com/repos/acme/web/issues/comments/55' } });

  // The first look at GitHub is a baseline: what was already there is kept, but not announced.
  inbox = [mentioned('2026-12-08T09:00:00Z')];
  await notifier.tick();
  assert.equal((await store.listNotifications({})).filter((item) => item.kind === 'mention').length, 0);
  let found = await attention();
  assert.deepEqual(found.sections.map((section) => section.key), ['mentions']);
  assert.deepEqual([found.count, found.sections[0].title, found.sections[0].items[0].kind, found.sections[0].items[0].mention.by], [1, 'Mentioned you', 'mention', 'dana']);

  // A newer mention on the same thread is a new one, and is announced.
  clock = new Date('2026-12-08T12:10:00Z');
  inbox = [mentioned('2026-12-08T12:05:00Z')];
  await notifier.tick();
  const announced = (await store.listNotifications({})).filter((item) => item.kind === 'mention');
  assert.equal(announced.length, 1);
  assert.match(announced[0].title, /dana mentioned you: Footer/);
  // (One entry for the thread: the new one stands in for the old.)
  found = await attention();
  assert.equal(found.count, 1);

  // ClickUp says so through its webhook: it is kept on the task, announced, and listed.
  const hook = { event: 'taskCommentPosted', task_id: 'cu1', history_items: [{ id: 'h', date: String(Date.parse('2026-12-08T12:20:00Z')), user: { id: 5, username: 'sam' }, comment: { id: 'c3', comment: [{ text: 'Over to you ' }, { type: 'tag', text: '@rob', user: { id: 777, username: 'rob' } }] } }] };
  await notifier.webhook('clickup', hook);
  await notifier.webhook('clickup', hook);
  assert.equal((await store.listNotifications({})).filter((item) => item.kind === 'mention').length, 2);
  assert.deepEqual([store.tasks[0].last_comment_by, store.tasks[0].last_comment_mine], ['sam', false]);
  found = await attention();
  assert.equal(found.count, 2);
  assert.ok(found.sections[0].items.some((item) => item.mention.source === 'clickup' && item.mention.title === 'Pricing page'));

  // Dismissed, it is gone; a poll does not bring it back.
  const key = found.sections[0].items.find((item) => item.mention.source === 'clickup').mention.key;
  assert.equal((await inject(app, { method: 'POST', url: '/v1/attention/mentions/dismiss', headers: { authorization: 'Bearer t' }, payload: { key } })).statusCode, 200);
  assert.equal((await inject(app, { method: 'POST', url: '/v1/attention/mentions/dismiss', headers: { authorization: 'Bearer t' }, payload: {} })).statusCode, 400);
  clock = new Date('2026-12-08T12:30:00Z');
  await notifier.tick();
  assert.equal((await attention()).count, 1);
});

test('a waiting task that has been answered is on Needs My Attention before its follow-up day', async () => {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  const base = { client_id: client.id, source: 'linear', scope: 's', seen_at: 'z', status: 'Todo', kind: 'issue', state: 'open', hold: 'waiting', hold_status: 'Todo', hold_since: '2026-12-10T09:00:00.000Z', follow_up_on: '2026-12-20' };
  await store.upsertTask({ ...base, external_id: 'ANSWERED', title: 'Answered', last_comment_at: '2026-12-11T09:00:00.000Z', last_comment_by: 'dana', last_comment_mine: false });
  await store.upsertTask({ ...base, external_id: 'OWN-NOTE', title: 'Own note', last_comment_at: '2026-12-11T09:00:00.000Z', last_comment_by: 'rob', last_comment_mine: true });
  await store.upsertTask({ ...base, external_id: 'SILENT', title: 'Silent' });
  const app = createApp({ store, apiAccessToken: 't', settings: {}, sync: async () => ({}), notifier: { reviewRequests: async () => [], mentions: async () => [] } });
  const found = (await inject(app, { url: '/v1/attention?today=2026-12-14', headers: { authorization: 'Bearer t' } })).json();
  assert.deepEqual(found.sections.map((section) => [section.key, section.title, section.items.map((item) => item.task.title)]), [['replies', 'New replies', ['Answered']]]);
  assert.equal(found.sections[0].items[0].task.new_reply, true);
});
