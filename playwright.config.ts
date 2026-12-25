import { defineConfig, devices } from '@playwright/test';

// Local runs: the production build, stubbed API, on a non-localhost name, because
// localhost switches on the sample history (HistoryArchive) that real visitors never see.
// Staging runs: E2E_BASE_URL=<preview URL> E2E_LIVE=1 npx playwright test (no stubs, no local server).
const baseURL = process.env.E2E_BASE_URL || 'http://taxsense.localhost:4173';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: 'list',
  use: {
    baseURL,
    // Some landing cards animate forever, so they never count as "stable" for a click.
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chrome', use: devices['Desktop Chrome'] },
    { name: 'safari', use: devices['Desktop Safari'] },
    { name: 'iphone', use: devices['iPhone 15'] },
    { name: 'android', use: devices['Pixel 7'] },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'npx vite build && npx vite preview --config e2e/vite.e2e.config.ts --host 127.0.0.1 --port 4173 --strictPort',
        url: 'http://127.0.0.1:4173',
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
        // Turns error reporting on; .invalid never resolves, so no report leaves the machine.
        env: { VITE_SENTRY_DSN: 'https://test@o0.ingest.sentry.invalid/1' },
      },
});
