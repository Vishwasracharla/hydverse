import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { buildId, simHash } from '../../tools/build-info.mjs';

export default defineConfig({
  plugins: [react()],
  define: { __BUILD_ID__: JSON.stringify(buildId()), __SIM_HASH__: JSON.stringify(simHash()) },
  build: { chunkSizeWarningLimit: 4000 },
  test: { include: ['test/**/*.test.ts'] },
});
