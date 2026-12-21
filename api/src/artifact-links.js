// The links on a task that are work to look at rather than part of the work (SDC-287): a design in Figma or Doop, a preview deployment, a
// page an agent made or checked. They come from what an agent wrote (its last reply in a thread, a pull request's description). The
// sources' own addresses (the issue, the pull request, a commit) and pm's own are left out: pm shows those already.
import { webUrl } from './link-previews.js';

// Where the work itself lives: not an artifact of it.
const sourceHosts = [
  /^(www\.)?github\.com$/, /(^|\.)githubusercontent\.com$/, /(^|\.)githubassets\.com$/, /^(www\.)?linear\.app$/, /^uploads\.linear\.app$/, /^app\.clickup\.com$/,
  /\.atlassian\.net$/, /^(www\.)?bitbucket\.org$/, /^t3\.codes$/
];
// The footer an agent's pull request ends with.
const attribution = /^https:\/\/claude\.com\/claude-code\b/i;
const pictureAddress = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i;

/** Whether this address is one worth showing as an artifact; `own` are pm's own web addresses (hosts), which are not. */
export function isArtifactLink(value, { own = [] } = {}) {
  const url = webUrl(value);
  if (!url || pictureAddress.test(url.pathname) || attribution.test(url.href)) return false;
  // GitHub is where the work is, except for its gists and pages (a deployed preview is `*.github.io`, which is not matched above).
  if (url.hostname === 'gist.github.com') return true;
  return !sourceHosts.some((host) => host.test(url.hostname)) && !own.includes(url.host);
}

const trailing = /[).,;:!?'"\]>*_]+$/;

/**
 * The links in a text (Markdown, HTML or plain), in order, once each: [{ url, title }]. `title` is the link's own text when it has some that
 * is not the address. Pictures (`![alt](address)`) are not links.
 */
export function linksIn(text, options = {}) {
  const source = String(text || '');
  const found = [];
  const add = (at, address, title = '') => {
    const clean = String(address || '').trim().replace(/^<|>$/g, '').replace(/&amp;/g, '&');
    if (!/^https?:\/\//i.test(clean) || clean.length > 1000) return;
    const url = webUrl(clean);
    if (!url || !isArtifactLink(url.href, options)) return;
    const label = String(title || '').replace(/\s+/g, ' ').trim();
    found.push({ at, url: url.href, title: label && !/^https?:\/\//i.test(label) ? label.slice(0, 200) : '' });
  };
  // What each pattern takes is blanked out (to the same length, so positions stay) and the bare-address pass does not read it again.
  const blank = (match) => ' '.repeat(match.length);
  let rest = source.replace(/!\[[^\]]*\]\(\s*<?[^)\s>]*>?[^)]*\)/g, blank);
  rest = rest.replace(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (match, href, inner, at) => { add(at, href, inner.replace(/<[^>]*>/g, '')); return blank(match); });
  rest = rest.replace(/\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (match, label, href, at) => { add(at, href, label); return blank(match); });
  for (const match of rest.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) add(match.index, match[0].replace(trailing, ''));
  found.sort((one, other) => one.at - other.at);
  const seen = new Set();
  return found.filter(({ url }) => !seen.has(url) && seen.add(url)).slice(0, 12).map(({ url, title }) => ({ url, title }));
}

/** The links `pm agent` reports for a thread, as [{ url, title }]: only web addresses of other sites (see `isArtifactLink`), at most eight, anything else dropped. */
export function threadLinks(value) {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set();
  const kept = [];
  for (const item of value) {
    const url = webUrl(typeof item?.url === 'string' ? item.url : '')?.href;
    if (!url || url.length > 1000 || seen.has(url) || !isArtifactLink(url)) continue;
    seen.add(url);
    kept.push({ url, title: typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '' });
  }
  return kept.slice(0, 8);
}
