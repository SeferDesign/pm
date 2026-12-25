import { test } from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { MemoryStore } from '../test-support/memory-store.js';
import { picturesIn } from '../src/pull-pictures.js';
import { threadImages } from '../src/images.js';

const auth = { authorization: 'Bearer t' };

test('pictures in a pull request come from its rendered description, else its Markdown; emoji and repeats are left out', () => {
  const html = '<p><a href="x"><img src="https://private-user-images.githubusercontent.com/1/a.png?jwt=a&amp;b=1" alt="Desktop"></a> <img class="emoji" src="https://github.githubassets.com/e.png" alt=":x:"> <img src="https://private-user-images.githubusercontent.com/1/a.png?jwt=a&amp;b=1" alt="again"></p>';
  assert.deepEqual(picturesIn({ body_html: html }), [{ url: 'https://private-user-images.githubusercontent.com/1/a.png?jwt=a&b=1', alt: 'Desktop' }]);
  assert.deepEqual(picturesIn({ body: 'Look ![Phone](https://cdn.example.com/p.png "title") and <img alt="Wide" src="https://cdn.example.com/w.png"> ![local](./x.png)' }),
    [{ url: 'https://cdn.example.com/p.png', alt: 'Phone' }, { url: 'https://cdn.example.com/w.png', alt: 'Wide' }]);
  assert.deepEqual(picturesIn({ body: null }), []);
});

test('thread images keep web addresses only, once each, at most eight', () => {
  assert.equal(threadImages(undefined), undefined);
  assert.deepEqual(threadImages([{ url: 'https://cdn.example.com/a.png', alt: ' One ' }, { url: 'https://cdn.example.com/a.png' }, { url: 'file:///etc/passwd' }, { url: 3 }, null]), [{ url: 'https://cdn.example.com/a.png', alt: 'One' }]);
  assert.equal(threadImages(Array.from({ length: 12 }, (_, index) => ({ url: `https://cdn.example.com/${index}.png` }))).length, 8);
});

async function setup(fetch) {
  const store = new MemoryStore();
  const client = await store.createClient({ slug: 'acme', name: 'Acme' });
  await store.createProject({ client_id: client.id, slug: 'app', name: 'App' });
  await store.upsertTask({ client_id: client.id, project_id: 1, source: 'linear', external_id: 'ENG-1', scope: 'linear:project:1', state: 'open', title: 'Fix', seen_at: 'z' });
  return { store, app: createApp({ store, apiAccessToken: 't', settings: { githubToken: 'gh' }, sync: async () => ({}), fetch }) };
}

test('a task\'s pictures: what the agent sent in its thread, and the pictures in its pull request, read live', async () => {
  const asked = [];
  const { store, app } = await setup(async (url, options) => {
    asked.push([url, options.headers.Accept]);
    return { ok: true, status: 200, json: async () => ({ body: '![Phone](https://cdn.example.com/p.png)', body_html: '<img src="https://cdn.example.com/p.png" alt="Phone">' }) };
  });
  const get = () => inject(app, { method: 'GET', url: '/v1/tasks/1/pictures', headers: auth });
  assert.deepEqual((await get()).json(), { pictures: [], problem: null });

  const report = (images, pr_url = '') => inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'abc', link: 'https://t3.example.com/abc', status: 'idle', pr_url, images }] } });
  await report([{ url: 'https://cdn.example.com/a.png', alt: 'Desktop' }, { url: 'javascript:alert(1)' }]);
  assert.deepEqual((await get()).json().pictures, [{ url: 'https://cdn.example.com/a.png', alt: 'Desktop', from: 'thread', link: 'https://t3.example.com/abc' }]);
  // A report that did not look at the messages leaves the pictures as they were.
  await report(undefined);
  assert.equal((await get()).json().pictures.length, 1);
  assert.equal((await inject(app, { method: 'GET', url: '/v1/tasks/1', headers: auth })).json().thread_states[0].images.length, 1);

  await report(undefined, 'https://github.com/acme/app/pull/9');
  const both = (await get()).json();
  assert.deepEqual(both.pictures.map((picture) => [picture.from, picture.url]), [['thread', 'https://cdn.example.com/a.png'], ['pull_request', 'https://cdn.example.com/p.png']]);
  assert.equal(both.pictures[1].link, 'https://github.com/acme/app/pull/9');
  assert.deepEqual(asked.find(([url]) => url.endsWith('/pulls/9')), ['https://api.github.com/repos/acme/app/pulls/9', 'application/vnd.github.full+json']);
  assert.ok(store);
});

test('a pull request that cannot be read is said, and the thread\'s pictures still come', async () => {
  const { app } = await setup(async () => ({ ok: false, status: 502, json: async () => ({ message: 'Bad gateway' }) }));
  await inject(app, { method: 'POST', url: '/v1/threads/report', headers: auth, payload: { threads: [{ task_id: 1, thread_id: 'abc', status: 'idle', pr_url: 'https://github.com/acme/app/pull/9', images: [{ url: 'https://cdn.example.com/a.png' }] }] } });
  const read = (await inject(app, { method: 'GET', url: '/v1/tasks/1/pictures', headers: auth })).json();
  assert.equal(read.pictures.length, 1);
  assert.match(read.problem, /Bad gateway|GitHub/);
});
