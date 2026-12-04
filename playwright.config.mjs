import { defineConfig } from '@playwright/test';

// PW_CHANNEL=msedge (or chrome) uses an installed browser instead of Playwright's Chromium.
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.spec.mjs',
  timeout: 60_000,
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:5181',
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 1400, height: 900 },
  },
  webServer: {
    command: 'node tests/server.mjs',
    url: 'http://127.0.0.1:5181/package.json',
    reuseExistingServer: !process.env.CI,
  },
});
