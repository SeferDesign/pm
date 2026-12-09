import { NextResponse } from 'next/server';

const apiBaseUrl = (
  process.env.API_INTERNAL_URL ||
  'http://api:3000'
).replace(/\/$/, '');

async function isValidSession(token) {
  try {
    const response = await fetch(`${apiBaseUrl}/v1/auth/session`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (response.ok) return true;
    if (response.status === 401 || response.status === 403) return false;
    return null;
  } catch {
    return null;
  }
}

export async function proxy(request) {
  const { pathname } = request.nextUrl;
  // Signing in and recovering a password need no session. The /api routes check the session themselves, and the OAuth
  // provider callbacks only carry a code (the API is called with the session cookie there).
  if (['/healthz', '/login', '/forgot-password', '/reset-password'].includes(pathname) || pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  const sessionToken = request.cookies.get('pm_session')?.value;
  if (sessionToken) {
    const validSession = await isValidSession(sessionToken);
    if (validSession) return NextResponse.next();
    if (validSession === null) {
      return new NextResponse('Service temporarily unavailable. Please try again shortly.', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '5'
        }
      });
    }
  }
  const loginUrl = request.nextUrl.clone();
  loginUrl.pathname = '/login';
  loginUrl.search = '';
  loginUrl.searchParams.set('next', `${pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|images/|favicon.ico|robots.txt).*)']
};
