import { defineConfig } from '@playwright/test';

// Each test starts its own copy of the app with its own data folder, so tests can overlap.
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 3,
  fullyParallel: true,
  timeout: 30_000,
  reporter: 'list',
});
