import { defineConfig, devices } from '@playwright/test';

const webPort = Number(process.env.E2E_WEB_PORT || 3190);
const apiPort = Number(process.env.E2E_API_PORT || 3191);

// Ports of its own and an API on an in-memory store: it never reads or writes the running stack. The web app has to be built first
// into its own folder (`npm run build:e2e` in this folder); CI does that before this.
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.mjs',
  timeout: 30_000,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${webPort}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    // The phone layout has its own navigation and a row that wraps instead of truncating.
    { name: 'phone', use: { ...devices['iPhone 14'], defaultBrowserType: 'chromium' } }
  ],
  webServer: [
    { command: 'node api-server.mjs', url: `http://127.0.0.1:${apiPort}/v1/health`, env: { API_PORT: String(apiPort), WEB_PORT: String(webPort) }, reuseExistingServer: false, timeout: 30_000 },
    {
      command: 'npm run start --workspace web',
      cwd: '..',
      url: `http://127.0.0.1:${webPort}/healthz`,
      env: { PORT: String(webPort), API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`, NODE_ENV: 'production', NEXT_DIST_DIR: '.next-e2e' },
      reuseExistingServer: false,
      timeout: 60_000
    }
  ]
});
