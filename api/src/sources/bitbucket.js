// Bitbucket Cloud: an account is the Atlassian email and an API token with scopes (id.atlassian.com → Security → API tokens →
// Create API token with scopes, app Bitbucket). Bitbucket's REST API takes them as Basic auth. pm keeps the two together,
// encrypted, as the account's token, like Jira. For now pm only connects and checks the account and lists the repositories it
// can see; it does not read tasks from Bitbucket yet.

/** The email and token an account holds. */
export function parseBitbucketToken(token) {
  try {
    const { email, token: secret } = JSON.parse(String(token));
    if (email && secret) return { email, token: secret };
  } catch {
    // fall through
  }
  throw Object.assign(new Error('Bitbucket: the account has no email and API token. Connect it again under Accounts'), { status: 401 });
}

/** What an account keeps as its token: the two things a Bitbucket call needs, as one text. */
export const bitbucketCredential = ({ email, token }) => JSON.stringify({ email: String(email).trim(), token: String(token).trim() });

/** One call to Bitbucket's REST API. 401/403/404 carry their status, so another connected account gets a turn. */
export async function bitbucketRequest(credential, path, { fetch = globalThis.fetch, what = 'Bitbucket' } = {}) {
  const { email, token } = parseBitbucketToken(credential);
  const response = await fetch(path.startsWith('https://') ? path : `https://api.bitbucket.org/2.0${path}`, {
    headers: { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw Object.assign(new Error(`${what}: ${data?.error?.message || data?.message || `HTTP ${response.status}`}`), { status: response.status });
  }
  return data;
}
