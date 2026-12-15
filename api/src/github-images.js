// Pictures kept in a GitHub repository (an agent commits a screenshot and links it from its pull request as
// `https://github.com/<owner>/<repo>/blob/<sha>/shot.png?raw=true`). In a private repository such an address shows only where you are
// signed in to GitHub, which the web app's browser often is and the apps never are. pm reads the file with the connected GitHub
// account (the contents API) and passes it on as a picture, like Linear's (linear-images.js). Only these two kinds of address count.
import { sniffImage } from './images.js';

export const githubImageLimits = { bytes: 15 * 1024 * 1024 };

/** `{ repo, ref, path }` for a github.com `blob`/`raw` address or a raw.githubusercontent.com one, else null. A branch name with a slash is not told apart. */
export function githubImageUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const parts = url.pathname.split('/').filter(Boolean).map((part) => { try { return decodeURIComponent(part); } catch { return null; } });
  if (parts.includes(null) || parts.includes('..') || parts.includes('.')) return null;
  let rest;
  if (url.hostname === 'github.com' && ['blob', 'raw'].includes(parts[2])) rest = parts.slice(3);
  else if (url.hostname === 'raw.githubusercontent.com') rest = parts.slice(2);
  else return null;
  const [ref, ...path] = rest;
  if (!parts[0] || !parts[1] || !ref || !path.length) return null;
  return { repo: `${parts[0]}/${parts[1]}`, ref, path: path.join('/') };
}

/** The picture at `found` (see above) read with `token`. Throws with `status` when refused or missing (so another account can be tried), 415 or 413. */
export async function fetchGithubImage({ repo, ref, path }, token, { fetch = globalThis.fetch } = {}) {
  const address = `https://api.github.com/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`;
  const response = await fetch(address, {
    headers: { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(20_000)
  });
  const fail = (status, message) => Object.assign(new Error(message), { status });
  if (!response.ok) throw fail(response.status, `GitHub answered ${response.status} for this picture`);
  if (Number(response.headers.get('content-length')) > githubImageLimits.bytes) throw fail(413, 'That picture is too large to show here');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length > githubImageLimits.bytes) throw fail(413, 'That picture is too large to show here');
  // The bytes decide what it is (no SVG, which can carry script).
  const kind = sniffImage(data);
  if (!kind) throw fail(415, 'That is not a picture');
  return { type: kind.type, data };
}
