import { defineConfig, devices } from '@playwright/test';
import { SITE } from './servers/addresses.ts';

const ci = process.env.CI !== undefined;

// Browser tests against the built app (docs/testing.md, docs/adr/0035). Run them with `pnpm test:e2e`, which
// builds first: testing an old build is a trap.
export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  // Half of a laptop's cores would be a dozen browsers at once, next to the API, Next.js and the databases.
  workers: ci ? 2 : 4,
  forbidOnly: ci,
  // A test that passes only at the second try has found something. In CI the second try records a trace of
  // it, and the run still counts as failed.
  retries: ci ? 1 : 0,
  failOnFlakyTests: ci,
  // Several browsers share a few cores: a page that takes 1 s alone can take 5 s here.
  expect: { timeout: 10_000 },
  timeout: 60_000,
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: SITE,
    ignoreHTTPSErrors: true, // the certificate is ours (servers/certificate.ts)
    timezoneId: 'Asia/Kolkata',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'chrome', use: devices['Desktop Chrome'] },
    {
      name: 'firefox',
      use: devices['Desktop Firefox'],
      testIgnore: ['accessibility.spec.ts', 'layout-shift.spec.ts'],
    },
    // WebKit, Safari's engine, as an iPhone: narrow, and without a Tab key for the keyboard test.
    {
      name: 'safari',
      use: devices['iPhone 15'],
      testIgnore: ['accessibility.spec.ts', 'layout-shift.spec.ts', 'keyboard.spec.ts'],
    },
  ],
  webServer: {
    command: 'node servers/start.ts',
    url: `${SITE}/api/v1/health/ready`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    stdout: 'pipe',
    timeout: 90_000,
    // Lets start.ts stop its children. Windows has no such signal: there Playwright ends the whole tree.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
  },
});
