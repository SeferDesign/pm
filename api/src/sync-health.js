// What a sync can tell you about how healthy it is: whether each project's read worked and when it last did, and how much of
// each source's API allowance is left. Both are noted as the sync runs, by watching the requests it already makes.

const sourceOfHost = [['api.github.com', 'github'], ['api.clickup.com', 'clickup'], ['api.linear.app', 'linear'], ['api.bitbucket.org', 'bitbucket']];
// Each source names its rate-limit headers a little differently; the reset is seconds since 1970, except Linear's (ms).
const rateHeaders = {
  github: { remaining: 'x-ratelimit-remaining', limit: 'x-ratelimit-limit', reset: 'x-ratelimit-reset', resetMs: false },
  clickup: { remaining: 'x-ratelimit-remaining', limit: 'x-ratelimit-limit', reset: 'x-ratelimit-reset', resetMs: false },
  linear: { remaining: 'x-ratelimit-requests-remaining', limit: 'x-ratelimit-requests-limit', reset: 'x-ratelimit-requests-reset', resetMs: true }
};

/** The source an API address belongs to, or null. */
export function sourceOfUrl(url) {
  const host = (() => {
    try {
      return new URL(String(url?.url ?? url)).host;
    } catch {
      return '';
    }
  })();
  return sourceOfHost.find(([name]) => host === name)?.[1] || null;
}

/** `{ remaining, limit, resets_at }` from a response's headers, or null when it carries none. */
export function readRateLimit(source, headers) {
  const names = rateHeaders[source];
  const value = (name) => {
    const raw = headers?.get?.(name);
    return raw === null || raw === undefined || raw === '' ? null : Number(raw);
  };
  const remaining = names ? value(names.remaining) : null;
  if (remaining === null || Number.isNaN(remaining)) return null;
  const reset = value(names.reset);
  const resetsAt = reset && !Number.isNaN(reset) ? new Date(names.resetMs ? reset : reset * 1000).toISOString() : null;
  return { remaining, limit: value(names.limit), resets_at: resetsAt };
}

/**
 * `fetch`, noting each source's rate limit as it goes: the lowest allowance seen this sync, with when it resets. `seen` is a
 * Map filled in as requests come back, `requests` (optional) one that counts the requests made to each source, and `notModified`
 * (optional) one that counts those a source answered with 304 (nothing changed, so nothing was sent).
 */
export function watchRateLimits(fetch, seen, requests = null, notModified = null) {
  return async (url, options) => {
    const source = sourceOfUrl(url);
    if (source && requests) requests.set(source, (requests.get(source) || 0) + 1);
    const response = await fetch(url, options);
    if (source && notModified && response?.status === 304) notModified.set(source, (notModified.get(source) || 0) + 1);
    const rate = source ? readRateLimit(source, response?.headers) : null;
    if (rate && (!seen.has(source) || rate.remaining <= seen.get(source).remaining)) seen.set(source, rate);
    return response;
  };
}
