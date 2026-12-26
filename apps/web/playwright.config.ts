import { defineConfig } from '@playwright/test';

// Checks behaviour only. Headless rendering here says nothing about laptop performance; use `pnpm bench`.
export default defineConfig({
  testDir: 'e2e',
  outputDir: '../../artifacts/e2e',
  fullyParallel: true,
  workers: 2,
  timeout: 45_000,
  // Software rendering of two pages at once can drop to a few frames a second.
  expect: { timeout: 15_000 },
  use: { actionTimeout: 20_000, baseURL: 'http://127.0.0.1:4174', viewport: { width: 1280, height: 720 } },
  webServer: [
    {
      command: 'vite build && vite preview --host 127.0.0.1 --port 4174 --strictPort',
      url: 'http://127.0.0.1:4174',
      reuseExistingServer: false,
    },
    {
      command: 'pnpm --filter @hydverse/server start',
      env: { PORT: '4175', VOICE_PORT: '4176' },
      url: 'http://127.0.0.1:4175/health',
      reuseExistingServer: false,
    },
  ],
});
