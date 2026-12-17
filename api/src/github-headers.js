// The headers every call to the GitHub API carries, so the version and the agent name are set in one place.
export const githubHeaders = (token, accept = 'application/vnd.github+json') => ({
  Accept: accept,
  Authorization: `Bearer ${token}`,
  'User-Agent': 'seferpm',
  'X-GitHub-Api-Version': '2022-11-28'
});
