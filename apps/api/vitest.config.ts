import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      // Repositories (Mongoose DB wrappers) are exercised by integration suites (Phase 100)
      exclude: ['src/**/*.test.ts', 'src/test/**', 'src/index.ts', 'src/repositories/**'],
      thresholds: {
        lines: 85,
        statements: 85,
        functions: 85,
        branches: 70,
        'src/utils/*.ts': {
          lines: 90,
          statements: 90,
          functions: 95,
        },
        'src/services/token-encryption.service.ts': {
          lines: 90,
          statements: 90,
          functions: 95,
        },
      },
    },
  },
});
