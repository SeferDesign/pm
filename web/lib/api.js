import 'server-only';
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

/** A GET from a server component, as the signed-in person: `{ data }` on success, `{ error, status }` otherwise. */
export async function getApiData(path) {
  try {
    const token = await sessionToken();
    const language = await acceptLanguage();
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
}

/** The query string for a set of filters, leaving out empty ones. */
export function query(params) {
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== ''));
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * How links to things outside pm open: the notes folder as the Mac sees it and the app for notes files, and whether
 * ClickUp links go to the ClickUp app or the browser. Set on the Sources page.
 */
export async function getLinks() {
  const { data } = await getApiData('/session');
  return {
    notesRoot: data?.notes_root || null,
    notesApp: data?.notes_app || 'obsidian',
    clickupLinks: data?.clickup_links || 'app',
    linearLinks: data?.linear_links || 'app'
  };
}
