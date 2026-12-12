// Making a GitHub repository, in the signed-in account or in an organization it belongs to. Private unless asked otherwise.
// Reading them is in sources/github.js and directory.js; this is the one place pm creates one.

const namePattern = /^[A-Za-z0-9._-]{1,100}$/;
const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

/** GitHub's rules for a repository's name, which it would otherwise quietly rewrite. */
export const validRepoName = (name) => namePattern.test(name) && name !== '.' && name !== '..' && !/\.git$/i.test(name);

/** A user or organization login. */
export const validOwner = (owner) => ownerPattern.test(owner);

async function request(path, { token, fetch, method = 'GET', body }) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'seferpm',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body && { 'Content-Type': 'application/json' })
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(20_000)
  });
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    // GitHub's 422 says what was wrong in `errors` ("name already exists on this account").
    const detail = (json?.errors || []).map((item) => item.message || item).filter((item) => typeof item === 'string').join('; ');
    const message = [json?.message, detail].filter(Boolean).join(': ') || `HTTP ${response.status}`;
    throw Object.assign(new Error(`GitHub: ${message}`), { status: response.status });
  }
  return json;
}

/**
 * Makes the repository `name` for `owner` (a login: the token's own account, or an organization it belongs to; empty
 * means the token's own account). Empty (no README), and private unless `isPrivate` is false.
 * Returns { full_name, name, owner, url, private, description }.
 */
export async function createGithubRepo({ name, owner = null, description = null, isPrivate = true }, { token, fetch = globalThis.fetch }) {
  const me = await request('/user', { token, fetch });
  const personal = !owner || owner.toLowerCase() === String(me.login).toLowerCase();
  let made;
  try {
    made = await request(personal ? '/user/repos' : `/orgs/${encodeURIComponent(owner)}/repos`, {
      token, fetch, method: 'POST', body: { name, private: isPrivate, ...(description && { description }) }
    });
  } catch (error) {
    // Not an organization this account is in (or one that does not exist): GitHub says 404.
    if (!personal && error.status === 404) throw Object.assign(new Error(`GitHub: ${owner} is not an organization ${me.login} belongs to`), { status: 404 });
    // No answer at all (a timeout, a dropped connection): GitHub may well have made it. Saying so beats a bare "aborted", and a
    // second try would only be told the name is taken.
    if (error.status === undefined) {
      throw new Error(`GitHub did not answer, so the repository ${personal ? me.login : owner}/${name} may have been made anyway. Check GitHub before trying again (${error.message})`);
    }
    throw error;
  }
  return {
    full_name: made.full_name, name: made.name, owner: made.owner?.login ?? (personal ? me.login : owner),
    url: made.html_url, private: Boolean(made.private), description: made.description || null
  };
}
