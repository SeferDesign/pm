import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { isArtifactLink, linksIn, threadLinks } from '../src/artifact-links.js';
import { cardIn, createLinkPreviews, privateAddress, webUrl } from '../src/link-previews.js';
import { demoClickupArtifacts, demoLinkPreviews, demoPicture } from '../src/demo-data.js';
import { clickupArtifactsIn } from '../src/clickup-artifacts.js';

const auth = { authorization: 'Bearer t' };
const png = demoPicture(8, 8, [10, 20, 30]);

test('links worth showing: other sites, not the sources, pm itself, pictures or an agent\'s footer', () => {
  const own = ['pm.example.com'];
  assert.equal(isArtifactLink('https://www.figma.com/design/abc/Home', { own }), true);
  assert.equal(isArtifactLink('https://gist.github.com/me/1', { own }), true);
  for (const address of ['https://github.com/acme/app/pull/9', 'https://linear.app/acme/issue/ENG-1', 'https://pm.example.com/tasks/3', 'https://cdn.example.com/a.png', 'https://claude.com/claude-code', 'http://localhost:3000/', 'ftp://example.com/a', 'https://user:pw@example.com/']) {
    assert.equal(isArtifactLink(address, { own }), false, address);
  }
});

test('links in Markdown, HTML and plain text come once each, with the words they were written with', () => {
  const text = [
    'Preview: [the staging site](https://staging.example.com/home?a=1&b=2), also https://staging.example.com/home?a=1&b=2.',
    'Design <https://www.figma.com/design/abc>. ![shot](https://cdn.example.com/s.png) and [PR](https://github.com/acme/app/pull/9)',
    '<a href="https://doop.example.com/c/1?x=1&amp;y=2">Canvas <b>one</b></a> (https://other.example.com/page).',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)'
  ].join('\n');
  assert.deepEqual(linksIn(text), [
    { url: 'https://staging.example.com/home?a=1&b=2', title: 'the staging site' },
    { url: 'https://www.figma.com/design/abc', title: '' },
    { url: 'https://doop.example.com/c/1?x=1&y=2', title: 'Canvas one' },
    { url: 'https://other.example.com/page', title: '' }
  ]);
  assert.deepEqual(linksIn(null), []);
  assert.equal(linksIn(Array.from({ length: 20 }, (_, index) => `https://s${index}.example.com/`).join(' ')).length, 12);
});

test('thread links keep web addresses only, once each, at most eight', () => {
  assert.equal(threadLinks(undefined), undefined);
  assert.deepEqual(threadLinks([{ url: 'https://a.example.com/x', title: ' One ' }, { url: 'https://a.example.com/x' }, { url: 'javascript:alert(1)' }, { url: 'http://127.0.0.1:9/x' }, { url: 'https://github.com/acme/app/pull/9' }, { url: 3 }, null]), [{ url: 'https://a.example.com/x', title: 'One' }]);
  assert.equal(threadLinks(Array.from({ length: 12 }, (_, index) => ({ url: `https://s${index}.example.com/` }))).length, 8);
});

test('pm only opens public web addresses', () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', 'nonsense']) assert.equal(privateAddress(address), true, address);
  for (const address of ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111']) assert.equal(privateAddress(address), false, address);
  assert.equal(webUrl('https://example.com:8443/x'), null);
  assert.equal(webUrl('https://printer.local/'), null);
  assert.equal(webUrl('file:///etc/passwd'), null);
  assert.equal(webUrl('https://example.com/a#frag').href, 'https://example.com/a');
});

test('a page\'s card comes from Open Graph, then Twitter\'s tags, then the plain ones', () => {
  const html = `<html><head><title>Plain &amp; title</title><meta name="description" content="Plain description">
    <meta property="og:title" content="The &quot;Card&quot;"><meta content="/img/card.png" property="og:image"><meta property='og:site_name' content='Example'>
    <meta name="twitter:description" content="Tweet description"><meta property="og:image" content="/second.png"></head><body><meta property="og:title" content="late"></body></html>`;
  assert.deepEqual(cardIn(html, 'https://example.com/a/b'), { title: 'The "Card"', description: 'Tweet description', image: 'https://example.com/img/card.png', site: 'Example' });
  assert.deepEqual(cardIn('<title> Just a title </title>', 'https://example.com/'), { title: 'Just a title', description: null, image: null, site: null });
  assert.equal(cardIn('<meta property="og:image" content="javascript:alert(1)">', 'https://example.com/').image, null);
});

const page = (head) => `<!doctype html><html><head>${head}</head><body>hi</body></html>`;
const respond = (body, type = 'text/html; charset=utf-8', status = 200, headers = {}) => new Response(body, { status, headers: { 'content-type': type, ...headers } });
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('a preview is read once and remembered in memory, a picture the same', async () => {
  const asked = [];
  let clock = 0;
  const previews = createLinkPreviews({
    now: () => clock, lookup: publicLookup,
    fetch: async (address) => {
      asked.push(address);
      if (address.endsWith('/card.png')) return respond(png, 'image/png');
      return respond(page('<meta property="og:title" content="Hello"><meta property="og:image" content="/card.png">'));
    }
  });
  assert.deepEqual(await previews.preview('https://example.com/p'), { url: 'https://example.com/p', title: 'Hello', description: null, image: 'https://example.com/card.png', site: null });
  await Promise.all([previews.preview('https://example.com/p'), previews.preview('https://example.com/p')]);
  assert.deepEqual(asked, ['https://example.com/p']);
  const first = await previews.picture('https://example.com/card.png');
  assert.equal(first.type, 'image/png');
  await previews.picture('https://example.com/card.png');
  assert.equal(asked.filter((address) => address.endsWith('card.png')).length, 1);
  // After the time to live it is read again.
  clock += 7 * 3_600_000;
  await previews.preview('https://example.com/p');
  assert.equal(asked.filter((address) => address.endsWith('/p')).length, 2);
});

test('a page that cannot be read gives an empty card (tried again soon); one that points inside is refused', async () => {
  let down = true;
  const previews = createLinkPreviews({
    lookup: async (host) => (host === 'inside.example.com' ? [{ address: '10.0.0.5', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]),
    fetch: async (address) => {
      if (address.startsWith('https://redirects.example.com')) return respond('', 'text/html', 302, { location: 'https://inside.example.com/admin' });
      if (down) throw new TypeError('fetch failed');
      return respond(page('<title>Back</title>'));
    }
  });
  const empty = await previews.preview('https://flaky.example.com/');
  assert.deepEqual([empty.title, empty.unavailable], [null, true]);
  down = false;
  assert.equal((await previews.preview('https://flaky.example.com/')).unavailable, true, 'remembered for a few minutes');
  await assert.rejects(previews.preview('https://inside.example.com/'), { status: 400 });
  await assert.rejects(previews.preview('https://redirects.example.com/'), { status: 400 });
  await assert.rejects(previews.preview('http://127.0.0.1/'), { status: 400 });
  await assert.rejects(previews.preview('https://example.com:8080/'), { status: 400 });
  await assert.rejects(previews.picture('https://inside.example.com/a.png'), { status: 400 });
});

test('the address is checked again as it connects, so a name cannot change under it', async () => {
  // Public when first asked, this machine when connecting (DNS rebinding).
  let asked = 0;
  const lookup = async () => [{ address: (asked += 1) === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  await assert.rejects(createLinkPreviews({ lookup }).picture('http://rebind.example.com/a.png'), { status: 400 });
  assert.equal(asked, 2);
});

test('only a real picture is passed on, and not a big one', async () => {
  const previews = createLinkPreviews({
    lookup: publicLookup,
    fetch: async (address) => {
      if (address.endsWith('/script.png')) return respond('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'image/png');
      if (address.endsWith('/big.png')) return respond(Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]), 'image/png');
      if (address.endsWith('/gone.png')) return respond('no', 'text/plain', 404);
      return respond(png, 'image/png');
    }
  });
  await assert.rejects(previews.picture('https://example.com/script.png'), { status: 415 });
  await assert.rejects(previews.picture('https://example.com/big.png'), { status: 413 });
  await assert.rejects(previews.picture('https://example.com/gone.png'), { status: 404 });
  assert.equal((await previews.picture('https://example.com/ok.png')).type, 'image/png');
  // A link straight to a picture is its own card picture.
  assert.equal((await previews.preview('https://example.com/ok.png')).image, 'https://example.com/ok.png');
});

async function setup({ fetch, linkPreviews } = {}) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source: 'linear', external_id: 'ENG-1', scope: 'linear:project:1', state: 'open', title: 'Fix', seen_at: 'z' });
  return { store, app: createApp({ store, apiAccessToken: 't', settings: { githubToken: 'gh', clickupToken: 'pk_test' }, sync: async () => ({}), fetch, linkPreviews, publicAppUrl: 'https://pm.example.com' }) };
}

test('a task\'s artifacts: the screenshots and links an agent left in its thread, and a pull request\'s, with pm\'s own links left out', async () => {
  const { app } = await setup({
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ body: 'Screens ![Phone](https://cdn.example.com/p.png)\n\nPreview: https://preview.example.com/x and [dupe](https://figma.example.com/f) and https://pm.example.com/tasks/1\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)', body_html: '<img src="https://cdn.example.com/p.png" alt="Phone">' }) })
  });
  const get = (path = 'artifacts') => inject(app, { method: 'GET', url: `/v1/tasks/1/${path}`, headers: auth });
  assert.deepEqual((await get()).json(), { artifacts: [], problem: null });
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'abc', link: 'https://t3.example.com/abc', status: 'idle', pr_url: 'https://github.com/acme/app/pull/9',
    images: [{ url: 'https://cdn.example.com/a.png', alt: 'Desktop' }], links: [{ url: 'https://figma.example.com/f', title: 'Design' }, { url: 'file:///etc/passwd' }] }] } });
  const { artifacts } = (await get()).json();
  assert.deepEqual(artifacts.map((item) => [item.kind, item.from, item.url, item.title ?? item.alt]), [
    ['image', 'thread', 'https://cdn.example.com/a.png', 'Desktop'],
    ['link', 'thread', 'https://figma.example.com/f', 'Design'],
    ['image', 'pull_request', 'https://cdn.example.com/p.png', 'Phone'],
    ['link', 'pull_request', 'https://preview.example.com/x', '']
  ]);
  assert.equal(artifacts[3].link, 'https://github.com/acme/app/pull/9');
  // The screenshots alone, for the apps before artifacts.
  assert.deepEqual((await get('pictures')).json().pictures.map((picture) => [picture.from, picture.url]), [['thread', 'https://cdn.example.com/a.png'], ['pull_request', 'https://cdn.example.com/p.png']]);
  // A report that did not look leaves the links as they were.
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'abc', status: 'idle' }] } });
  assert.equal((await inject(app, { method: 'GET', url: '/v1/tasks/1', headers: auth })).json().thread_states[0].links.length, 1);
});

test('the link preview routes answer through the previewer, need a sign-in and refuse what pm will not open', async () => {
  const previews = createLinkPreviews({ lookup: publicLookup, fetch: async (address) => (address.endsWith('.png') ? respond(png, 'image/png') : respond(page('<meta property="og:title" content="Hi"><meta property="og:image" content="https://example.com/i.png">'))) });
  const { app } = await setup({ linkPreviews: previews });
  const call = (url, headers = auth) => inject(app, { method: 'GET', url, headers });
  assert.equal((await call('/v1/link-preview?url=https%3A%2F%2Fexample.com%2Fp', {})).statusCode, 401);
  const card = await call('/v1/link-preview?url=https%3A%2F%2Fexample.com%2Fp');
  assert.deepEqual([card.statusCode, card.json().title, card.json().image], [200, 'Hi', 'https://example.com/i.png']);
  assert.equal((await call('/v1/link-preview?url=http%3A%2F%2F127.0.0.1%2F')).statusCode, 400);
  assert.equal((await call('/v1/link-preview')).statusCode, 400);
  const picture = await call('/v1/link-images?url=https%3A%2F%2Fexample.com%2Fi.png');
  assert.deepEqual([picture.statusCode, picture.headers['content-type'], picture.rawPayload.length], [200, 'image/png', png.length]);
  assert.equal((await call('/v1/link-images?url=http%3A%2F%2F10.0.0.1%2Fa.png')).statusCode, 400);
});

test('the demo\'s made-up sites have cards and pictures without asking anyone', async () => {
  const demo = demoLinkPreviews({ preview: async () => 'real preview', picture: async () => 'real picture' });
  const card = await demo.preview('https://figma.example.com/design/x');
  assert.equal(card.site, 'Figma');
  assert.equal((await demo.picture(card.image)).type, 'image/png');
  assert.equal(await demo.preview('https://elsewhere.example.org/'), 'real preview');
});

const attached = (title, extra) => ({ title, url: `https://t1.p.clickup-attachments.com/t1/${title}?authz_token=x`, url_w_query: `https://t1.p.clickup-attachments.com/t1/${title}?view=open&authz_token=x`, size: 2048, ...extra });
const clickupTask = {
  attachments: [
    attached('mock.png', { date: 2, extension: 'png', mimetype: 'image/png' }),
    attached('image.png', { date: 1, extension: 'png', mimetype: 'image/png' }),
    attached('demo.mp4', { date: 3, extension: 'mp4', mimetype: 'video/mp4' }),
    attached('gone.png', { mimetype: 'image/png', deleted: true }),
    { title: 'Shared drive', url: 'https://drive.example.com/folder', date: 4 },
    { title: 'bad', url: 'javascript:alert(1)' }
  ],
  custom_fields: [{ type: 'url', name: 'Staging', value: 'https://staging.example.com/' }, { type: 'url', name: 'Empty' }, { type: 'text', name: 'Note', value: 'https://no.example.com/' }],
  markdown_description: 'See [the design](https://figma.example.com/f) and [the file](https://t1.p.clickup-attachments.com/t1/demo.mp4) at https://app.clickup.com/t/abc'
};

test('a ClickUp task\'s attachments are pictures, files and links, with its website fields and the links in its description', () => {
  assert.deepEqual(clickupArtifactsIn(clickupTask).map((item) => [item.kind, item.title ?? item.alt]), [
    ['image', ''], ['image', 'mock.png'], ['file', 'demo.mp4'], ['link', 'Shared drive'], ['link', 'Staging'], ['link', 'the design']
  ]);
  const file = clickupArtifactsIn(clickupTask).find((item) => item.kind === 'file');
  assert.deepEqual([file.url.includes('view=open'), file.mimetype, file.size], [true, 'video/mp4', 2048]);
  assert.deepEqual(clickupArtifactsIn({}), []);
});

test('a ClickUp task\'s artifacts are read from ClickUp when asked for, and say so when they cannot be', async () => {
  let down = false;
  const { app, store } = await setup({ fetch: async (address) => {
    assert.match(address, /api\.clickup\.com\/api\/v2\/task\/abc\?/);
    return down ? new Response('{"err":"Task not found"}', { status: 404 }) : new Response(JSON.stringify(clickupTask));
  } });
  await store.upsertTask({ client_id: 1, project_id: 1, source: 'clickup', external_id: 'abc', scope: 'clickup:project:1', state: 'open', title: 'Post', url: 'https://app.clickup.com/t/abc', seen_at: 'z' });
  const task = await store.getTaskByExternalId('clickup', 'abc');
  const get = async () => (await inject(app, { method: 'GET', url: `/v1/tasks/${task.id}/artifacts`, headers: auth })).json();
  const found = await get();
  assert.equal(found.problem, null);
  assert.deepEqual([found.artifacts.length, found.artifacts[0].from, found.artifacts[0].link], [6, 'clickup', 'https://app.clickup.com/t/abc']);
  down = true;
  assert.match((await get()).problem, /Task not found/);
});

test('the demo\'s ClickUp task has made-up attachments, kept once', async () => {
  const made = [];
  const read = demoClickupArtifacts({ createImage: async (image) => made.push(image) });
  await read({ external_id: 'cu-86a1b2c' });
  const found = await read({ external_id: 'cu-86a1b2c' });
  assert.deepEqual([made.length, found.map((item) => item.kind)], [2, ['image', 'image', 'file', 'file', 'link']]);
  assert.deepEqual(await read({ external_id: 'other' }), []);
});

test('a pull request\'s GitHub artifacts are links to them, with their pictures and links, each picture once', async () => {
  const upload = (n) => `https://github.com/user-attachments/assets/0000000${n}-aaaa-bbbb-cccc-000000000000`;
  const signed = (n, jwt) => `https://private-user-images.githubusercontent.com/1/2-0000000${n}-aaaa-bbbb-cccc-000000000000.png?jwt=${jwt}`;
  let listStatus = 200;
  const rendered = [];
  const { app } = await setup({ fetch: async (address, options) => {
    if (address.endsWith('/markdown')) {
      rendered.push(JSON.parse(options.body));
      // The same upload signed again, the description's screenshot uploaded a second time, and one of its own.
      return new Response(`<img src="${signed(1, 'two')}" alt="x"><img src="${signed(2, 'two')}" alt="Checkout on a phone"><img src="${signed(3, 'two')}" alt="Flow diagram">`);
    }
    if (address.includes('/artifacts?')) {
      return new Response(JSON.stringify(listStatus === 200 ? [
        { number: 1, name: 'visual report', type: 'generic', body: `![x](${upload(1)}) [Design](https://figma.example.com/f)` },
        { number: 2, name: 'coverage', type: 'embedded_html', body: '<a href="https://no.example.com/">x</a><img src="https://no.example.com/a.png">' }
      ] : { message: 'no' }), { status: listStatus });
    }
    return new Response(JSON.stringify({ body: 'x', body_html: `<img src="${signed(1, 'one')}" alt="a"><img src="${signed(4, 'one')}" alt="Checkout on a phone">` }));
  } });
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'abc', status: 'idle', pr_url: 'https://github.com/acme/app/pull/9' }] } });
  const get = async () => (await inject(app, { method: 'GET', url: '/v1/tasks/1/artifacts', headers: auth })).json();
  const found = await get();
  assert.equal(found.problem, null);
  assert.deepEqual(found.artifacts.map((item) => [item.kind, item.url, item.title ?? item.alt]), [
    ['image', signed(1, 'one'), 'a'],
    ['image', signed(4, 'one'), 'Checkout on a phone'],
    ['image', signed(3, 'two'), 'Flow diagram'],
    ['link', 'https://github.com/acme/app/pull/9/artifacts/1', 'visual report'],
    ['link', 'https://figma.example.com/f', 'Design'],
    ['link', 'https://github.com/acme/app/pull/9/artifacts/2', 'coverage']
  ]);
  assert.ok(found.artifacts.every((item) => item.from === 'pull_request' && !('document' in item)));
  assert.deepEqual([rendered.length, rendered[0].context, rendered[0].mode], [1, 'acme/app', 'gfm']);
  // Without the preview there is nothing to report; a failure is, and the description's pictures stay.
  listStatus = 404;
  assert.deepEqual([(await get()).problem, (await get()).artifacts.length], [null, 2]);
  listStatus = 500;
  const failed = await get();
  assert.match(failed.problem, /acme\/app#9 artifacts/);
  assert.equal(failed.artifacts.length, 2);
});
