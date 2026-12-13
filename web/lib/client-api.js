'use client';

/** Where the browser sends API calls: the web server's /api, which forwards them (with your session) to the API. */
export const browserApiBaseUrl = '/api';

/**
 * A call to the API from the browser. Throws with the API's error message; a signed-out answer sends you to sign in, unless
 * `signIn` is false (a wrong current password also answers 401, and the password recovery pages have no one signed in).
 */
export async function apiFetch(path, { method = 'GET', body, signIn = true } = {}) {
  const response = await fetch(`${browserApiBaseUrl}${path.startsWith('/') ? path : `/${path}`}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  });
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (signIn && response.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
    window.location.assign(`/login?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
  }
  if (!response.ok) {
    // The status and the whole answer go along, for callers that act on them (a note that changed elsewhere comes back with a 409).
    const error = new Error(data?.error || `Request failed (${response.status})`);
    Object.assign(error, { status: response.status, data });
    throw error;
  }
  return data;
}
