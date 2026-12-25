import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.integration.test.ts'],
    // As in the client package: listing collects tests without starting Odoo.
    globalSetup:
      process.env.GODOO_INTEGRATION_LIST === 'true' ? [] : './tests/integration-setup.ts',
    testTimeout: 600_000,
    hookTimeout: 600_000,
    pool: 'forks',
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
