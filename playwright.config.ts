import { defineConfig } from '@playwright/test';

/**
 * Tests that use the real app like a person would.
 *   npm run build && npm run e2e                          the app from `out/`
 *   BLUEPRINT_EXE="C:\...\Blueprint.exe" npm run e2e      the installed app
 * On Linux, put `xvfb-run -a` in front.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // Each file is one story in one running app, so its steps go in order.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});
