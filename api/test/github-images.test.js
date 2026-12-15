import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { githubImageUrl } from '../src/github-images.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const address = 'https://github.com/acme/app/blob/716fe61da1873155ecdc7942d94f5f48ef042446/shots/one%20two.png?raw=true';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function setup({ answer, githubToken = 'gh_token' } = {}) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers });
    return answer(String(url));
  };
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', sync: async () => ({}), settings: { githubToken }, fetch });
  return { calls, get: (url, headers = auth) => inject(app, { method: 'GET', url: `/v1/github-images?url=${encodeURIComponent(url)}`, headers }) };
}

test('only a file in a GitHub repository counts', () => {
  assert.deepEqual(githubImageUrl(address), { repo: 'acme/app', ref: '716fe61da1873155ecdc7942d94f5f48ef042446', path: 'shots/one two.png' });
  assert.deepEqual(githubImageUrl('https://raw.githubusercontent.com/acme/app/main/a.png?token=x'), { repo: 'acme/app', ref: 'main', path: 'a.png' });
  assert.deepEqual(githubImageUrl('https://github.com/acme/app/raw/abc/a.png'), { repo: 'acme/app', ref: 'abc', path: 'a.png' });
  for (const no of ['http://github.com/acme/app/blob/abc/a.png', 'https://github.com/acme/app/pull/9', 'https://github.com/acme/app/blob/abc', 'https://evil.example/acme/app/blob/abc/a.png',
    'https://github.com.evil.example/acme/app/blob/abc/a.png', 'https://github.com/acme/app/blob/abc/../a.png', 'https://github.com/acme/app/blob/abc/%2e%2e/a.png', 'nonsense', undefined]) {
    assert.equal(githubImageUrl(no), null, String(no));
  }
});

test('a picture in a private repository is read with the connected account and passed on', async () => {
  const { calls, get } = setup({ answer: () => new Response(png, { status: 200, headers: { 'content-type': 'application/vnd.github.raw; charset=utf-8' } }) });
  const shown = await get(address);
  assert.equal(shown.statusCode, 200);
  assert.equal(shown.headers['content-type'], 'image/png');
  assert.match(shown.headers['content-security-policy'], /sandbox/);
  assert.equal(shown.rawPayload.equals(png), true);
  assert.equal(calls[0].url, 'https://api.github.com/repos/acme/app/contents/shots/one%20two.png?ref=716fe61da1873155ecdc7942d94f5f48ef042446');
  assert.equal(calls[0].headers.Authorization, 'Bearer gh_token');
});

test('it needs a signed-in person, a GitHub address and a connected account', async () => {
  const { calls, get } = setup({ answer: () => new Response(png) });
  assert.equal((await get(address, {})).statusCode, 401);
  assert.equal((await get('https://evil.example/a.png')).statusCode, 400);
  assert.equal(calls.length, 0, 'nothing was fetched');
  assert.equal((await setup({ githubToken: '', answer: () => new Response(png) }).get(address)).statusCode, 404);
});

test('what GitHub refuses, or is not a picture (an SVG can carry script), is not passed on', async () => {
  assert.equal((await setup({ answer: () => new Response('no', { status: 404 }) }).get(address)).statusCode, 404);
  assert.equal((await setup({ answer: () => new Response('<svg onload="1"/>') }).get(address)).statusCode, 415);
  assert.equal((await setup({ answer: () => { throw new TypeError('fetch failed'); } }).get(address)).statusCode, 502);
});
