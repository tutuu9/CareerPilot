import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 3,
  /* The scenario fills the database, then every page is opened with real content. */
  projects: [
    { name: 'scenario', testMatch: 'scenario.spec.ts' },
    { name: 'pages', testMatch: 'pages.spec.ts', dependencies: ['scenario'], fullyParallel: true },
  ],
  forbidOnly: Boolean(process.env['CI']),
  reporter: [['list'], ['html', { open: 'never' }]],
  timeout: 45_000,
  expect: { timeout: 15_000 },
  use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:3210', locale: 'en-GB', timezoneId: 'Europe/Warsaw', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: { command: 'node e2e/stand.ts', url: 'http://localhost:3210/api/health', timeout: 120_000, stdout: 'pipe', reuseExistingServer: !process.env['CI'] },
});
