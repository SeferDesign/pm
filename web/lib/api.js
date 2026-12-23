import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';

export const apiBaseUrl = (process.env.API_INTERNAL_URL || 'http://localhost:3001').replace(/\/+$/, '');
export const sessionCookieName = 'pm_session';

/** The signed-in person's session token, from their cookie. */
export async function sessionToken() {
  return (await cookies()).get(sessionCookieName)?.value;
}

/** The reader's language as their browser sends it ("en-AU,en;q=0.9"), or undefined. */
export async function acceptLanguage() {
  return (await headers()).get('accept-language') || undefined;
}

/** The reader's first language tag ("en-AU"), for formatting times and dates the way they write them. */
export async function requestLocale() {
  for (const part of String((await acceptLanguage()) || '').split(',')) {
    const tag = part.split(';')[0].trim();
    try {
      if (tag && tag !== '*') return Intl.getCanonicalLocales(tag)[0];
    } catch {
      // try the next one
    }
  }
  return undefined;
}

// One GET per address, token and language for each page request: the layout and the page (or two parts of a page) that ask for the
// same thing share one answer instead of each making a round trip. React keeps this for the request only, so nothing is held between them.
const readApi = cache(async (path, token, language) => {
  try {
    const response = await fetch(`${apiBaseUrl}/v1${path.startsWith('/') ? path : `/${path}`}`, {
      cache: 'no-store',
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(language && { 'Accept-Language': language }) }
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { error: body?.error || `API returned ${response.status}`, status: response.status };
    return { data: body };
  } catch {
    return { error: 'The API is not reachable. Check that the API service is running.' };
  }
});

/** A GET from a server component, as the signed-in person: `{ data }` on success, `{ error, status }` otherwise. The same GET twice in one page request is made once; treat the answer as read-only. */
export async function getApiData(path) {
  return readApi(path, await sessionToken(), await acceptLanguage());
}

/** The query string for a set of filters, leaving out empty ones. */
export function query(params) {
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * How links to things outside pm open: whether ClickUp and Linear links go to their apps or the browser. Set on each source's page.
 */
export async function getLinks() {
  const { data } = await getApiData('/session');
  return {
    clickupLinks: data?.clickup_links || 'app',
    linearLinks: data?.linear_links || 'app'
  };
}
