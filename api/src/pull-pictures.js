// The pictures in a pull request's description (the screenshots an agent adds to its pull request), read live from GitHub with the
// account that reads the project, like a pull request's standing: they are not kept in pm. A repository's own pictures need GitHub's
// rendering of the description (`body_html`), which signs their addresses for a few minutes, so they are read when a page opens.

import { githubHeaders } from './github-headers.js';
import { linksIn } from './artifact-links.js';

const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = (text) => String(text).replace(/&(amp|lt|gt|quot|#39);/g, (match) => entities[match]);

/** The pictures in GitHub's rendering of a description (`<img src alt>`) or, without it, in the Markdown (`![alt](address)`). */
export function picturesIn({ body_html: html, body }) {
  const found = [];
  if (html) {
    for (const tag of String(html).match(/<img\b[^>]*>/gi) || []) {
      const src = /\bsrc="([^"]+)"/i.exec(tag)?.[1];
      // Emoji are pictures too: leave them out.
      if (!src || /\bclass="[^"]*\bemoji\b/i.test(tag)) continue;
      found.push({ url: decode(src), alt: decode(/\balt="([^"]*)"/i.exec(tag)?.[1] || '') });
    }
  } else {
    for (const match of String(body || '').matchAll(/!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?[^)]*\)/g)) found.push({ url: match[2], alt: match[1] });
    for (const match of String(body || '').matchAll(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) found.push({ url: match[1], alt: /\balt="([^"]*)"/i.exec(match[0])?.[1] || '' });
  }
  const seen = new Set();
  return found.filter((picture) => /^https?:\/\//i.test(picture.url) && !seen.has(picture.url) && seen.add(picture.url)).slice(0, 12);
}

/** A pull request's description's pictures and links, read from GitHub: { pictures: [{ url, alt }], links: [{ url, title }] }. */
export async function readPullArtifacts(repo, number, { token, fetch = globalThis.fetch, own = [] }) {
  const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}`, {
    headers: githubHeaders(token, 'application/vnd.github.full+json'),
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`GitHub ${repo}#${number}: ${data?.message || `HTTP ${response.status}`}`), { status: response.status });
  return { pictures: picturesIn(data || {}), links: linksIn(data?.body || '', { own }) };
}
