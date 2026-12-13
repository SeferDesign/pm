import { test } from 'node:test';
import assert from 'node:assert/strict';
import nextConfig, { securityHeaders } from '../next.config.mjs';

test('every route gets the headers that keep pm out of other sites\' frames and stop a browser guessing types', async () => {
  const [{ source, headers }] = await nextConfig.headers();
  assert.equal(source, '/:path*');
  const byName = Object.fromEntries(headers.map(({ key, value }) => [key, value]));
  assert.equal(byName['X-Content-Type-Options'], 'nosniff');
  assert.equal(byName['X-Frame-Options'], 'DENY');
  assert.match(byName['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.match(byName['Permissions-Policy'], /camera=\(\)/);
  // A script policy would break Next.js's inline scripts, and form-action the sign-in redirects.
  assert.doesNotMatch(byName['Content-Security-Policy'], /script-src|form-action/);
  assert.equal(securityHeaders.some(({ key }) => key === 'Strict-Transport-Security'), process.env.BUILD_ENV === 'prod');
});
