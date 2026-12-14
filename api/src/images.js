// Pictures pasted into notes and descriptions. The clients shrink them first (a few hundred kB); the server keeps what it is given,
// as long as it really is a picture of a kind a browser shows safely (no SVG, which can carry script), and hands back an address.
//
// Where they are kept: in the cloud, an S3 bucket behind CloudFront (CDN_BUCKET and CDN_PUBLIC_URL, set by the host from the
// stack, under images/), so the picture is served from the CDN and never touches the API or the database. Anywhere else (the local stack, the tests)
// they go in the `images` table and are served by `GET /v1/images/...`.
import { randomBytes } from 'node:crypto';

export const imageLimits = { bytes: 5 * 1024 * 1024 };

const kinds = [
  { type: 'image/png', ext: 'png', is: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/jpeg', ext: 'jpg', is: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/gif', ext: 'gif', is: (b) => b.length > 6 && ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('latin1')) },
  { type: 'image/webp', ext: 'webp', is: (b) => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' }
];

/** The kind of picture these bytes are ({ type, ext }), or null. The bytes decide, not what the sender said they were. */
export function sniffImage(bytes) {
  const found = kinds.find((kind) => kind.is(bytes));
  return found ? { type: found.type, ext: found.ext } : null;
}

export const newImageToken = () => randomBytes(16).toString('hex');

/** `<token>.<ext>` as it appears in an address: the extension is for the people and the Markdown readers that go by it. */
export const imageFileName = (token, ext) => `${token}.${ext}`;

/** The token and type an address's file name stands for, or null. */
export function parseImageFileName(name) {
  const found = /^([0-9a-f]{32})\.(png|jpg|gif|webp)$/.exec(String(name));
  return found ? { token: found[1], type: kinds.find((kind) => kind.ext === found[2]).type } : null;
}

/** The picture's bytes from the base64 a client sends (a data URL's prefix is tolerated); null when it is not valid base64. */
export function decodeImage(data) {
  if (typeof data !== 'string') return null;
  const payload = data.replace(/^data:[^,]*,/, '');
  if (!payload || !/^[A-Za-z0-9+/\s]+=*\s*$/.test(payload)) return null;
  return Buffer.from(payload, 'base64');
}

/** Keeps pictures in the database and serves them from the API: `put` answers with the picture's address under `apiUrl`. */
export function databaseImages(store) {
  return {
    kind: 'database',
    async put({ token, ext, type, bytes }, { apiUrl }) {
      await store.createImage({ token, content_type: type, data: bytes });
      return `${apiUrl}/v1/images/${imageFileName(token, ext)}`;
    },
    get: (token) => store.getImage(token)
  };
}

/** Where pictures sit in the CDN's bucket, which can hold other things too (the API's key may only add under this). */
export const cdnPrefix = 'images';

/**
 * Keeps pictures in an S3 bucket that CloudFront serves at `publicUrl` (the bucket is private; only the distribution reads it).
 * The key is `images/<token>.<ext>`, so a picture's address is `<publicUrl>/images/<token>.<ext>`. Credentials come from the
 * environment (the API's own key). `send` is the S3 client's (made from there when not given).
 */
export function s3Images({ bucket, publicUrl, send, region = process.env.AWS_REGION }) {
  if (!bucket || !publicUrl) throw new Error('Pictures in the CDN need CDN_BUCKET and CDN_PUBLIC_URL');
  const base = publicUrl.replace(/\/+$/, '');
  let client;
  const sender = send || (async (command) => {
    if (!client) client = new (await import('@aws-sdk/client-s3')).S3Client({ region });
    return client.send(command);
  });
  return {
    kind: 's3',
    async put({ token, ext, type, bytes }) {
      const { PutObjectCommand } = await import('@aws-sdk/client-s3');
      // A picture never changes at its address, so it can be cached for good everywhere.
      await sender(new PutObjectCommand({ Bucket: bucket, Key: `${cdnPrefix}/${imageFileName(token, ext)}`, Body: bytes, ContentType: type, CacheControl: 'public, max-age=31536000, immutable' }));
      return `${base}/${cdnPrefix}/${imageFileName(token, ext)}`;
    },
    // Served by the CDN, not by the API.
    get: async () => null
  };
}

/** Where pictures go: S3 when CDN_BUCKET is set, else the database. */
export function imageStorageFromEnv(store, env = process.env) {
  return env.CDN_BUCKET ? s3Images({ bucket: env.CDN_BUCKET, publicUrl: env.CDN_PUBLIC_URL }) : databaseImages(store);
}

/** The screenshots `pm agent` reports for a thread, as [{ url, alt }]: only web addresses, at most eight, anything else dropped. */
export function threadImages(value) {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set();
  const kept = [];
  for (const item of value) {
    const url = typeof item?.url === 'string' ? item.url.trim() : '';
    if (!/^https?:\/\/\S+$/.test(url) || url.length > 1000 || seen.has(url)) continue;
    seen.add(url);
    kept.push({ url, alt: typeof item.alt === 'string' ? item.alt.trim().slice(0, 200) : '' });
  }
  return kept.slice(0, 8);
}
