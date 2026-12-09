import 'server-only';
import { cookies } from 'next/headers';

export const apiBaseUrl = (process.env.API_INTERNAL_URL || 'http://localhost:3001').replace(/\/+$/, '');
export const sessionCookieName = 'pm_session';

/** The signed-in person's session token, from their cookie. */
export async function sessionToken() {
  return (await cookies()).get(sessionCookieName)?.value;
}

/** A GET from a server component, as the signed-in person: `{ data }` on success, `{ error, status }` otherwise. */
export async function getApiData(path) {
  try {
    const token = await sessionToken();
    const response = await fetch(`${apiBaseUrl}/v1${path.startsWith('/') ? path : `/${path}`}`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined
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
