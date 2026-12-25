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

// GitHub's pull request artifacts (https://docs.github.com/en/rest/pulls/artifacts, a preview): Markdown or HTML documents attached to
// a pull request. Each is listed as a link to its page, and a Markdown one also gives its pictures and links.
const artifactLimit = 10;

/**
 * A Markdown artifact's body as GitHub renders it, which signs a private repository's pictures (the artifacts API has no `body_html`).
 * Null when it cannot be rendered: the pictures are then read from the Markdown.
 */
async function renderedBody(repo, text, { token, fetch }) {
  try {
    const response = await fetch('https://api.github.com/markdown', {
      method: 'POST',
      headers: { ...githubHeaders(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, mode: 'gfm', context: repo }),
      signal: AbortSignal.timeout(20_000)
    });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

/**
 * A pull request's artifacts: { documents: [{ url, title, pictures, links }], problem }. A repository or account without the preview is
 * refused or not found, which is no problem to report: there are no artifacts.
 */
async function readDocuments(repo, number, { token, fetch, own }) {
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}/artifacts?commit_oid=all&per_page=${artifactLimit}`, {
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(20_000)
    });
    if ([403, 404, 410, 422].includes(response.status)) return { documents: [], problem: null };
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || `HTTP ${response.status}`);
    const documents = await Promise.all((Array.isArray(data) ? data : []).slice(0, artifactLimit).map(async (artifact) => {
      // An HTML artifact is a page of its own: only its link.
      const body = artifact.type === 'generic' ? String(artifact.body || '') : '';
      const html = /!\[|<img\b/i.test(body) ? await renderedBody(repo, body, { token, fetch }) : null;
      return {
        url: `https://github.com/${repo}/pull/${number}/artifacts/${Number(artifact.number)}`,
        title: String(artifact.name || 'Artifact').slice(0, 200),
        pictures: picturesIn({ body, body_html: html }),
        links: linksIn(body, { own })
      };
    }));
    return { documents, problem: null };
  } catch (error) {
    return { documents: [], problem: `GitHub ${repo}#${number} artifacts: ${error.message}` };
  }
}

/**
 * The pictures and links of a pull request's description and of its GitHub artifacts, read from GitHub:
 * { pictures: [{ url, alt, document }], links: [{ url, title }], problem }. `document` is the artifact a picture is in (none for the
 * description's).
 */
export async function readPullArtifacts(repo, number, { token, fetch = globalThis.fetch, own = [] }) {
  const response = await fetch(`https://api.github.com/repos/${repo}/pulls/${number}`, {
    headers: githubHeaders(token, 'application/vnd.github.full+json'),
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(`GitHub ${repo}#${number}: ${data?.message || `HTTP ${response.status}`}`), { status: response.status });
  const { documents, problem } = await readDocuments(repo, number, { token, fetch, own });
  return {
    pictures: [...picturesIn(data || {}), ...documents.flatMap((document) => document.pictures.map((picture) => ({ ...picture, document: document.url })))],
    links: [...linksIn(data?.body || '', { own }), ...documents.flatMap((document) => [{ url: document.url, title: document.title }, ...document.links])],
    problem
  };
}

// An upload keeps its id in the address GitHub signs it under, which changes on every read.
const uploadId = /^https:\/\/(?:github\.com\/user-attachments\/assets\/|private-user-images\.githubusercontent\.com\/[^?]*?)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
// Captions that say nothing about which picture it is.
const vagueCaption = /^(?:(?:image|screenshot|screen shot|picture|photo|before|after)?[\s\d()_:-]*|.*\.(?:png|jpe?g|gif|webp|svg))$/i;
const captionOf = (picture) => {
  const caption = String(picture.alt || '').trim().toLowerCase();
  return vagueCaption.test(caption) ? null : caption;
};

/**
 * Whether an artifact's picture is one already listed: the same upload, or (an agent uploads the same screenshot to the description and
 * the artifact, which makes two addresses) the same caption as a picture from somewhere else.
 */
export function isRepeatPicture(picture, listed) {
  const id = uploadId.exec(picture.url)?.[1] || picture.url;
  const caption = picture.document && captionOf(picture);
  return listed.some((other) => (uploadId.exec(other.url)?.[1] || other.url) === id || caption && other.document !== picture.document && captionOf(other) === caption);
}
