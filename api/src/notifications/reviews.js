// Pull requests where someone asked you to review, read with GitHub's search (one request per connected account). pm's own sync
// only reads what is assigned to you, so a review request, which assigns nothing, has to be asked for.
import { identify } from '../accounts.js';

const lower = (value) => String(value || '').toLowerCase();

/** The open pull requests waiting on each connected GitHub account, limited to the repositories pm follows (`repos`, "owner/name"). */
export async function fetchReviewRequests(credentials, repos, { fetch = globalThis.fetch } = {}) {
  const followed = new Set(repos.map(lower));
  if (!followed.size) return { requests: [], checked: 0 };
  const found = new Map();
  let checked = 0;
  for (const credential of credentials) {
    if (!credential.token) continue;
    try {
      const { login } = await identify('github', credential, fetch);
      const query = new URLSearchParams({ q: `is:pr is:open archived:false review-requested:${login}`, per_page: '50', sort: 'updated' });
      const response = await fetch(`https://api.github.com/search/issues?${query}`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${credential.token}`, 'User-Agent': 'seferpm', 'X-GitHub-Api-Version': '2022-11-28' },
        signal: AbortSignal.timeout(20_000)
      });
      if (!response.ok) continue;
      checked += 1;
      for (const item of (await response.json()).items || []) {
        const repo = String(item.repository_url || '').split('/repos/')[1];
        if (!repo || !followed.has(lower(repo))) continue;
        found.set(`${lower(repo)}#${item.number}:${lower(login)}`, {
          repo, number: item.number, title: item.title, url: item.html_url, author: item.user?.login || null, draft: Boolean(item.draft), reviewer: login, updated_at: item.updated_at || null
        });
      }
    } catch {
      // This account could not be asked just now; the next look tries again.
    }
  }
  return { requests: [...found.values()], checked };
}
