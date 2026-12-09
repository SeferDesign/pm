/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Required so the dev server accepts requests proxied through nginx at pm.loc, and from any other host you use (a
  // Tailscale name, say): ALLOWED_DEV_ORIGINS in .env, comma separated, such as "my-mac.my-tailnet.ts.net,*.my-tailnet.ts.net".
  allowedDevOrigins: ['pm.loc', ...(process.env.ALLOWED_DEV_ORIGINS || '').split(',').map((host) => host.trim()).filter(Boolean)]
};

export default nextConfig;
