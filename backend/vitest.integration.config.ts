// Roberto C Kakui
// Integration tests need a real PostgreSQL (DATABASE_URL). They run only with `npm run test:integration`.
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.integration.test.ts'],
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'integration-test-secret-that-is-at-least-32-chars',
      // Older integration tests identify users with x-user-id; allowed only in this test config.
      AUTH_DEV_HEADER: 'true',
    },
    // Requests share one database; run files one at a time to keep timings predictable.
    fileParallelism: false,
    testTimeout: 20000,
  },
});
