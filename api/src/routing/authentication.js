// Who is making a request. A credential can be the shared API_ACCESS_TOKEN (local development and tooling), a personal API
// key, an OAuth access token (the `pm` command and the Mac app), or a browser session (the cookie or the same token as a
// bearer). The middleware only records what it found; the layer after it decides whether that is enough.
import { createHash, timingSafeEqual } from 'node:crypto';
import { hashSessionToken } from '../auth/session.js';
import { hashOAuthToken, isOAuthAccessToken } from './oauth/routes.js';

export const sessionCookieName = 'pm_session';
const bearerPattern = /^Bearer\s+(.+)$/i;

export function tokenMatches(candidate, expected) {
  if (typeof candidate !== 'string' || !expected) return false;
  const left = Buffer.from(candidate);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || !header) return null;
  for (const entry of header.split(';')) {
    const [rawName, ...rawValue] = entry.trim().split('=');
    if (rawName !== name) continue;
    const value = rawValue.join('=');
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return null;
}

export function createAuthenticationMiddleware(store, apiAccessToken) {
  return async (req, res, next) => {
    const bearerToken = req.get('authorization')?.match(bearerPattern)?.[1];
    if (tokenMatches(bearerToken, apiAccessToken)) {
      req.authSource = 'api_access_token';
      req.authRateLimitKey = 'api_access_token';
      return next();
    }
    // The CLI, the Apple app and the MCP server use OAuth tokens, so look for those first: an API key lookup would only miss.
    if (isOAuthAccessToken(bearerToken)) {
      const oauthToken = await store.getOAuthAccessToken(hashOAuthToken(bearerToken));
      if (oauthToken) {
        req.authSource = 'oauth';
        req.authScopes = oauthToken.scope.split(' ');
        req.authOAuthUserId = oauthToken.user_id;
        req.authUserId = oauthToken.user_id;
        req.authRateLimitKey = `oauth:${oauthToken.grant_id}`;
        return next();
      }
    }
    const apiKey = typeof bearerToken === 'string' && bearerToken ? await store.touchApiKeyLastUsed?.(bearerToken) : undefined;
    if (apiKey) {
      req.authSource = 'api_key';
      req.authScopes = apiKey.scope.split(' ');
      req.authUserId = apiKey.user_id ?? null;
      req.authRateLimitKey = `api_key:${createHash('sha256').update(bearerToken).digest('hex')}`;
      return next();
    }
    const sessionTokenHash = hashSessionToken(bearerToken || readCookie(req, sessionCookieName));
    if (sessionTokenHash) {
      const session = await store.getUserSessionByTokenHash(sessionTokenHash);
      if (session) {
        req.authUser = { id: session.id, email: session.email, first_name: session.first_name, last_name: session.last_name };
        req.authSessionId = session.session_id;
        req.authUserId = session.id;
        req.authSource = 'user_session';
      }
    }
    return next();
  };
}
