import test from 'node:test';
import assert from 'node:assert/strict';
import inject from 'light-my-request';
import { createApp } from '../src/app.js';
import { decodeImage, imageStorageFromEnv, parseImageFileName, s3Images, sniffImage } from '../src/images.js';
import { MemoryStore } from '../test-support/memory-store.js';

const auth = { authorization: 'Bearer t' };
// The smallest valid PNG: a 1x1 pixel.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

function setup(options = {}) {
  const store = new MemoryStore();
  const app = createApp({ store, apiAccessToken: 't', sync: async () => ({}), settings: {}, ...options });
  return { store, call: (method, url, payload, headers = auth) => inject(app, { method, url, headers, ...(payload !== undefined && { payload }) }) };
}

test('the bytes decide what kind of picture it is', () => {
  assert.deepEqual(sniffImage(png), { type: 'image/png', ext: 'png' });
  assert.deepEqual(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0])), { type: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(sniffImage(Buffer.from('GIF89a....')), { type: 'image/gif', ext: 'gif' });
  assert.deepEqual(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), { type: 'image/webp', ext: 'webp' });
  assert.equal(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffImage(Buffer.from('plain text')), null);
});

test('base64 is read with or without a data URL prefix, and nothing else is', () => {
  assert.equal(decodeImage(`data:image/png;base64,${png.toString('base64')}`).equals(png), true);
  assert.equal(decodeImage(png.toString('base64')).equals(png), true);
  for (const bad of [undefined, 42, '', 'not base64!!', '<svg>']) assert.equal(decodeImage(bad), null, String(bad));
  assert.equal(parseImageFileName('0123456789abcdef0123456789abcdef.png').type, 'image/png');
  for (const bad of ['../x.png', '0123.png', '0123456789abcdef0123456789abcdef.svg', '0123456789abcdef0123456789abcdef']) assert.equal(parseImageFileName(bad), null, bad);
});

test('a picture is kept and shown to anyone who has its address', async () => {
  const { call } = setup({ publicApiUrl: 'https://api.example.com/' });
  const saved = await call('POST', '/v1/images', { data: png.toString('base64') });
  assert.equal(saved.statusCode, 201);
  const { url, content_type: type } = saved.json();
  assert.match(url, /^https:\/\/api\.example\.com\/v1\/images\/[0-9a-f]{32}\.png$/);
  assert.equal(type, 'image/png');

  // No sign-in needed to read it back, and it is cached for good.
  const shown = await call('GET', new URL(url).pathname, undefined, {});
  assert.equal(shown.statusCode, 200);
  assert.equal(shown.headers['content-type'], 'image/png');
  assert.match(shown.headers['cache-control'], /immutable/);
  assert.equal(shown.rawPayload.equals(png), true);
  assert.equal((await call('GET', '/v1/images/0123456789abcdef0123456789abcdef.png', undefined, {})).statusCode, 404);
});

test('only signed-in people can add pictures, and only real ones', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/v1/images', { data: png.toString('base64') }, {})).statusCode, 401);
  assert.equal((await call('POST', '/v1/images', {})).statusCode, 400);
  const svg = await call('POST', '/v1/images', { data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64') });
  assert.equal(svg.statusCode, 415);
  const huge = await call('POST', '/v1/images', { data: Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]).toString('base64') });
  assert.equal(huge.statusCode, 413);
});

test('in the cloud a picture goes to the bucket and its address is the CDN\'s', async () => {
  const sent = [];
  const images = s3Images({ bucket: 'pm-images', publicUrl: 'https://cdn.example.com/', send: async (command) => { sent.push(command.input); } });
  const { call } = setup({ images });
  const saved = await call('POST', '/v1/images', { data: png.toString('base64') });
  assert.equal(saved.statusCode, 201);
  const { url } = saved.json();
  assert.match(url, /^https:\/\/cdn\.example\.com\/images\/[0-9a-f]{32}\.png$/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].Bucket, 'pm-images');
  assert.equal(sent[0].Key, new URL(url).pathname.slice(1)); // images/<token>.png
  assert.equal(sent[0].ContentType, 'image/png');
  assert.match(sent[0].CacheControl, /immutable/);
  assert.equal(Buffer.from(sent[0].Body).equals(png), true);
  // The API does not serve what the CDN does.
  assert.equal((await call('GET', `/v1/${new URL(url).pathname.slice(1)}`, undefined, {})).statusCode, 404);
});

test('a failed upload to the bucket is not reported as kept', async () => {
  const images = s3Images({ bucket: 'pm-images', publicUrl: 'https://cdn.example.com', send: async () => { throw new Error('denied'); } });
  const { call } = setup({ images });
  assert.equal((await call('POST', '/v1/images', { data: png.toString('base64') })).statusCode, 500);
});

test('the bucket is chosen by the environment, and needs its address', () => {
  assert.equal(imageStorageFromEnv(new MemoryStore(), {}).kind, 'database');
  assert.equal(imageStorageFromEnv(new MemoryStore(), { CDN_BUCKET: 'b', CDN_PUBLIC_URL: 'https://i.example.com' }).kind, 's3');
  assert.throws(() => imageStorageFromEnv(new MemoryStore(), { CDN_BUCKET: 'b' }), /CDN_PUBLIC_URL/);
});
