// The browser's way to the API. The browser only ever talks to this web server: it carries your session cookie to the API as
// a bearer token, relays the cookie the API sets when you sign in, and refuses requests that did not come from this site.
import { apiBaseUrl, sessionCookieName } from '../../../lib/api.js';
import { clientAddress } from '../../../lib/client-ip.js';
import { isSameOriginRequest } from '../../../lib/request-origin.js';

async function forward(request, context) {
  const { path } = await context.params;
  const method = request.method;
  const hasBody = !['GET', 'HEAD'].includes(method);
  if (hasBody && !isSameOriginRequest(request)) return Response.json({ error: 'Request origin is not allowed' }, { status: 403 });

  const token = request.cookies.get(sessionCookieName)?.value;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() || request.nextUrl.protocol.slice(0, -1);
  const origin = request.headers.get('origin') || (host ? `${protocol}://${host}` : null);
  // The API sees this server as the caller, so without the visitor's address every sign-in attempt on the web would share one rate limit.
  const address = clientAddress(request.headers);
  try {
    const response = await fetch(`${apiBaseUrl}/v1/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`, {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        // So the API sets a Secure cookie when you are on https, and so links it builds point back at this site.
        'X-Forwarded-Proto': protocol,
        ...(address && { 'X-Forwarded-For': address }),
        ...(origin && { Origin: origin }),
        'User-Agent': request.headers.get('user-agent') || '',
        // With `cache: 'no-store'`, Node's fetch would add `Cache-Control: no-cache` beside this, and the API would always answer in full.
        ...(method === 'GET' && request.headers.get('if-none-match') && { 'If-None-Match': request.headers.get('if-none-match'), 'Cache-Control': 'max-age=0' }),
        ...(request.headers.get('accept-language') && { 'Accept-Language': request.headers.get('accept-language') }),
        ...(hasBody && { 'Content-Type': 'application/json' })
      },
      body: hasBody ? await request.text() : undefined,
      cache: 'no-store'
    });
    const type = response.headers.get('content-type') || 'application/json';
    // A picture (Linear's, read for you by the API) is passed on as the bytes it is, and may be kept by your browser for the day the API says.
    if (response.ok && type.startsWith('image/')) {
      const picture = new Headers({ 'Content-Type': type, 'Cache-Control': response.headers.get('cache-control') || 'private, max-age=3600' });
      for (const name of ['content-security-policy', 'content-disposition']) if (response.headers.has(name)) picture.set(name, response.headers.get(name));
      return new Response(await response.arrayBuffer(), { status: 200, headers: picture });
    }
    // What the API lets you keep and check again (`private, no-cache`, with its ETag) is passed on as that, so an unchanged answer is
    // a 304 to the browser too. Everything else is not kept.
    const revalidate = response.headers.get('cache-control') === 'private, no-cache' && response.headers.get('etag');
    const headers = new Headers({ 'Content-Type': type, 'Cache-Control': revalidate ? 'private, no-cache' : 'no-store' });
    if (revalidate) headers.set('ETag', revalidate);
    for (const cookie of response.headers.getSetCookie()) headers.append('Set-Cookie', cookie);
    // Signing out drops what the browser kept of yours.
    if (path.join('/') === 'auth/logout' && response.ok) headers.set('Clear-Site-Data', '"cache"');
    return new Response([204, 304].includes(response.status) ? null : await response.text(), { status: response.status, headers });
  } catch {
    return Response.json({ error: 'The API is not reachable. Check that the API service is running.' }, { status: 502 });
  }
}

export const GET = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
export const dynamic = 'force-dynamic';
