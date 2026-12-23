// Where GitHub and ClickUp send the browser back after you sign in. The code goes to the API (which holds the app's
// client secret), then you land back on Accounts, or wherever the sign-in started. One the Apple app
// started goes back to the app instead.
import { apiBaseUrl, sessionCookieName } from '../../../../lib/api.js';
import { appCallbackUrl, isAppSignIn } from '../../../../lib/app-sign-in.js';

const back = (path, params) => new Response(null, { status: 303, headers: { Location: `${path}?${new URLSearchParams(params)}`, 'Cache-Control': 'no-store' } });

export async function GET(request, context) {
  const { provider } = await context.params;
  const search = request.nextUrl.searchParams;
  if (isAppSignIn(search.get('state'))) return new Response(null, { status: 303, headers: { Location: appCallbackUrl(provider, search), 'Cache-Control': 'no-store' } });
  if (search.get('error')) return back('/connections/accounts', { error: search.get('error_description') || search.get('error') });
  try {
    const response = await fetch(`${apiBaseUrl}/v1/accounts/${encodeURIComponent(provider)}/callback`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${request.cookies.get(sessionCookieName)?.value ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: search.get('code'), state: search.get('state') }),
      cache: 'no-store'
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) return back('/connections/accounts', { error: body?.error || `Sign-in failed (${response.status})` });
    return back(body.return_to || '/connections/accounts', { connected: `${provider}:${body.account.login}` });
  } catch {
    return back('/connections/accounts', { error: 'The API is not reachable. Check that the API service is running.' });
  }
}
