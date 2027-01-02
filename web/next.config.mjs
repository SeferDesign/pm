// What every page and API answer says about how a browser may treat it. No script policy: Next.js puts inline scripts in every page.
// (The sources' sign-in pages are reached by redirects and form posts, so form-action is left alone too.)
export const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // pm is never shown inside another site's page, which is how a click is stolen.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  // Only on the cloud build, as the API does: a browser ignores it over http, and the local https address should not be pinned.
  ...(process.env.BUILD_ENV === 'prod' ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : [])
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The browser smoke test (e2e/) builds into a folder of its own, so it never replaces what a running stack serves.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  reactStrictMode: true,
  // @seferdesign/ui ships its JSX source: Next compiles it with the app.
  transpilePackages: ['@seferdesign/ui'],
  // Sources and Accounts became pages of Connections; the old addresses (bookmarks, notifications, sign-in returns) keep working.
  async redirects() {
    return [
      { source: '/sources', destination: '/connections/sources', permanent: true },
      { source: '/accounts', destination: '/connections/sources', permanent: false },
      { source: '/workflows', destination: '/clients', permanent: false }
    ];
  },
  // Required so the dev server accepts requests proxied through nginx at pm.localhost, and from any other host you use (a
  // Tailscale name, say): ALLOWED_DEV_ORIGINS in .env, comma separated, such as "my-mac.my-tailnet.ts.net,*.my-tailnet.ts.net".
  allowedDevOrigins: ['pm.localhost', ...(process.env.ALLOWED_DEV_ORIGINS || '').split(',').map((host) => host.trim()).filter(Boolean)]
};

export default nextConfig;
