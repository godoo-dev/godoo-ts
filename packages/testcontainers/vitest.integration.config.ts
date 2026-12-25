import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: ['tests/**/*.integration.test.ts'],
    testTimeout: 600_000,
    hookTimeout: 600_000,
    pool: 'forks',
    // Every file starts and removes its own containers, so files can run at the same time.
    // Each worker runs up to two Odoo and Postgres pairs; three workers fit a 4-CPU, 8 GiB Docker.
    fileParallelism: true,
    maxWorkers: 3,
    sequence: { concurrent: false },
  },
});
