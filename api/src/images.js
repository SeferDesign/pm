// Pictures pasted into notes and descriptions. The clients shrink them first (a few hundred kB); the server keeps what it is given,
// as long as it really is a picture of a kind a browser shows safely (no SVG, which can carry script), and hands back an address.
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
