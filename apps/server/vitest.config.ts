import { defineConfig } from 'vitest/config';

// These tests run in real time. Three at once keeps a four-core laptop on schedule.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 20_000, maxWorkers: 3 } });
