import { defineConfig } from '@playwright/test';

// E2E_PORT lets two copies of the site run their suites side by side.
const PORT = Number(process.env.E2E_PORT ?? 4173);
// LIVE=https://faxeum.com runs the same suite against the deployed site instead of a local build.
const LIVE = process.env.LIVE;

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: LIVE ?? `http://localhost:${PORT}`,
    browserName: 'chromium',
    headless: true,
    // CI has no GPU: the home page's WebGL runs on Chrome's software renderer, which needs an explicit opt-in.
    launchOptions: { args: ['--use-mock-keychain', '--enable-unsafe-swiftshader'] },
  },
  // The production build, served with the same headers Cloudflare Pages sends.
  webServer: LIVE
    ? undefined
    : {
        command: `npx vite preview --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: false,
      },
});
