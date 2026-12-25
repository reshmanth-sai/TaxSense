import { defineConfig } from 'vitest/config';

// Integration tests talk to the Neon `hardening-test` branch and to Upstash
// inside a per-run `tstest:<runId>:` namespace. Run with:
//   npx vitest run --config vitest.integration.config.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    setupFiles: ['./tests/integration/setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
