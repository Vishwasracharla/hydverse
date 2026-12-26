import { defineConfig } from 'vitest/config';

// Real browsers, real audio streams and the real media server. Needs a built web app, so run it with pnpm test:voice.
export default defineConfig({ test: { include: ['test-voice/**/*.test.ts'], testTimeout: 170_000, hookTimeout: 90_000 } });
