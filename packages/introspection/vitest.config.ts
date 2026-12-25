import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    // Files share workers: one process per file cost more CPU than the tests.
    isolate: false,
    exclude: ['**/*.integration.test.ts', '**/node_modules/**', '**/dist/**'],
  },
});
