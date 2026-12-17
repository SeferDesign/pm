// The pull requests an agent thread opened, as `pm agent` reports them: [{ url, state }], newest first.

const states = ['open', 'merged', 'closed'];

/** What is kept of a report's `pulls`: at most 20 with an http(s) address, once each, each with a state it knows (else "open"). */
export function threadPulls(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const pulls = [];
  for (const item of value) {
    const url = typeof item?.url === 'string' ? item.url.trim().slice(0, 1024) : '';
    if (!/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    const state = String(item.state || '').toLowerCase();
    pulls.push({ url, state: states.includes(state) ? state : 'open' });
    if (pulls.length === 20) break;
  }
  return pulls.length ? pulls : null;
}
