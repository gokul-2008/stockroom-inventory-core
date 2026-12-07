// Roberto C Kakui
// Unit tests only. Integration tests have their own config (vitest.integration.config.ts).
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.integration.test.ts', 'node_modules/**'],
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'unit-test-secret-that-is-at-least-32-chars-long',
    },
  },
});
