import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { linearUploadUrl } from '../src/linear-images.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
const address = 'https://uploads.linear.app/ws/file/pic';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function setup({ answer, linearToken = 'lin_api_key' } = {}) {
  const calls = [];
  const fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers });
    return answer(String(url), calls.length);
  };
  const app = createApp({ store: new MemoryStore(), apiAccessToken: 't', sync: async () => ({}), settings: { linearToken }, fetch });
  const get = (url, headers = auth) => inject(app, { method: 'GET', url: `/v1/linear-images?url=${encodeURIComponent(url)}`, headers });
  return { calls, get };
}
const image = (type = 'image/png', body = png) => new Response(body, { status: 200, headers: { 'content-type': type } });

test('only https addresses at Linear\'s file storage count', () => {
  assert.equal(linearUploadUrl(address).hostname, 'uploads.linear.app');
  for (const no of ['http://uploads.linear.app/a/b', 'https://linear.app/a/b', 'https://uploads.linear.app.evil.example/a', 'https://evil.example/uploads.linear.app/a', 'https://user:pw@uploads.linear.app/a', 'https://uploads.linear.app:8443/a', 'https://uploads.linear.app/', 'nonsense', undefined]) {
    assert.equal(linearUploadUrl(no), null, String(no));
  }
});

test('a picture kept by Linear is read with the connected account\'s token and passed on as a picture', async () => {
  const { calls, get } = setup({ answer: () => image() });
  const shown = await get(address);
  assert.equal(shown.statusCode, 200);
  assert.equal(shown.headers['content-type'], 'image/png');
  assert.match(shown.headers['content-security-policy'], /sandbox/);
  assert.match(shown.headers['cache-control'], /private/);
  assert.equal(shown.rawPayload.equals(png), true);
  assert.equal(calls[0].url, address);
  assert.equal(calls[0].headers.Authorization, 'lin_api_key');
});

test('an OAuth token goes after Bearer', async () => {
  const { calls, get } = setup({ linearToken: 'oauth-token', answer: () => image() });
  await get(address);
  assert.equal(calls[0].headers.Authorization, 'Bearer oauth-token');
});

test('it needs a signed-in person, a Linear address and a connected account', async () => {
  const { calls, get } = setup({ answer: () => image() });
  assert.equal((await get(address, {})).statusCode, 401);
  assert.equal((await get('https://evil.example/a.png')).statusCode, 400);
  assert.equal(calls.length, 0, 'nothing was fetched');
  const none = setup({ linearToken: '', answer: () => image() });
  assert.equal((await none.get(address)).statusCode, 404);
});

test('what Linear refuses, or is not a picture, or is too big, is not passed on', async () => {
  assert.equal((await setup({ answer: () => new Response('no', { status: 403 }) }).get(address)).statusCode, 404);
  assert.equal((await setup({ answer: () => image('text/html', Buffer.from('<script>1</script>')) }).get(address)).statusCode, 415);
  const big = setup({ answer: () => new Response(png, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(50 * 1024 * 1024) } }) });
  assert.equal((await big.get(address)).statusCode, 413);
  assert.equal((await setup({ answer: () => { throw new TypeError('fetch failed'); } }).get(address)).statusCode, 502);
});

test('a hand-on to a signed address elsewhere is followed without the token, and only over https', async () => {
  const signed = setup({ answer: (url) => (url === address ? new Response(null, { status: 302, headers: { location: 'https://storage.example.com/signed?x=1' } }) : image()) });
  const shown = await signed.get(address);
  assert.equal(shown.statusCode, 200);
  assert.equal(signed.calls.length, 2);
  assert.equal(signed.calls[1].url, 'https://storage.example.com/signed?x=1');
  assert.equal(signed.calls[1].headers.Authorization, undefined);
  for (const bad of ['http://storage.example.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://[::1]/a', 'https://internal/a']) {
    const refused = setup({ answer: () => new Response(null, { status: 302, headers: { location: bad } }) });
    assert.equal((await refused.get(address)).statusCode, 502, bad);
    assert.equal(refused.calls.length, 1, bad);
  }
  const loop = setup({ answer: () => new Response(null, { status: 302, headers: { location: 'https://storage.example.com/again' } }) });
  assert.equal((await loop.get(address)).statusCode, 502);
});
