import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
const bearerPattern = /^Bearer\s+\S+$/i;
const oauthPublicPattern = /^\/oauth\/(?:token|register|revoke|device_authorization)$/;
const sessionCookiePattern = /(?:^|;\s*)pm_session=/;

function createLimiter(identifier, defaults, options) {
  return rateLimit({
    ...defaults,
    ...options,
    identifier,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' }
  });
}

// Requests a minute for each signed-in user (or credential). The apps refresh several lists at once and keep a screen live, so
// this is generous; API_RATE_LIMIT changes it, and 0 or a bad value keeps the default.
const defaultApiLimit = 1200;
export function apiRateLimit(value = process.env.API_RATE_LIMIT) {
  const limit = Number.parseInt(value, 10);
  return Number.isFinite(limit) && limit > 0 ? limit : defaultApiLimit;
}

export function createRateLimiters(options = {}) {
  return {
    api: createLimiter('api', {
      windowMs: 60_000,
      limit: apiRateLimit(),
      keyGenerator: (req) => req.authUser
        ? `user:${req.authUser.id}`
        : req.authRateLimitKey || ipKeyGenerator(req.ip),
      skip: (req) => req.method === 'OPTIONS' || req.path === '/health'
    }, options.api),
    auth: createLimiter('authentication', {
      windowMs: 15 * 60_000,
      limit: 20,
      skip: (req) => !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
    }, options.auth),
    // Registration is open to anyone, so it is limited on its own and cannot be used up by (or use up) sign-in attempts.
    register: createLimiter('oauth-registration', {
      windowMs: 15 * 60_000,
      limit: 20,
      skip: (req) => req.method !== 'POST'
    }, options.register),
    reset: createLimiter('password-reset', {
      windowMs: 15 * 60_000,
      limit: 5,
      skip: (req) => req.method !== 'POST'
    }, options.reset)
  };
}

export function createOriginProtection(allowedOrigins) {
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || bearerPattern.test(req.get('authorization') || '') ||
        oauthPublicPattern.test(req.path)) return next();
    const origin = req.get('origin');
    const sameOrigin = `${req.protocol}://${req.get('host')}`;
    const hasSessionCookie = sessionCookiePattern.test(req.get('cookie') || '');
    if ((origin && origin !== sameOrigin && !allowedOrigins.includes(origin)) ||
        (!origin && (hasSessionCookie || req.get('sec-fetch-site') === 'cross-site'))) {
      return res.status(403).json({ error: 'Request origin is not allowed' });
    }
    return next();
  };
}

/**
 * Counts failed password sign-ins for each account, whatever address they come from, so many addresses cannot be used to guess one
 * password (the per-address limit above does not stop that). After `limit` failures in `windowMs` the account is refused until the
 * window has passed; a sign-in that works clears it. Held in memory, so each server process counts for itself, and it forgets
 * on restart: it slows guessing, it does not replace a strong password. Unknown addresses are counted the same, so the answer
 * does not say whether an account exists.
 */
export function createLoginThrottle({ limit = 10, windowMs = 15 * 60_000, maxAccounts = 10_000, now = Date.now } = {}) {
  const failures = new Map();
  const live = (key) => {
    const entry = failures.get(key);
    if (entry && entry.resetAt <= now()) failures.delete(key);
    return failures.get(key);
  };
  return {
    /** Seconds until this account may try again, or 0 when it may. */
    retryAfter(key) {
      const entry = live(key);
      return entry && entry.count >= limit ? Math.max(Math.ceil((entry.resetAt - now()) / 1000), 1) : 0;
    },
    fail(key) {
      const entry = live(key);
      if (entry) {
        entry.count += 1;
        return;
      }
      if (failures.size >= maxAccounts) failures.delete(failures.keys().next().value);
      failures.set(key, { count: 1, resetAt: now() + windowMs });
    },
    clear(key) {
      failures.delete(key);
    }
  };
}
