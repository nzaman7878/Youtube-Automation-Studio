import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts'],
      thresholds: {
        lines: 85,
        statements: 85,
        functions: 60,
        branches: 58,
        'src/utils/*.ts': {
          lines: 90,
          statements: 90,
          functions: 100,
        },
        'src/config/*.ts': {
          lines: 90,
          statements: 90,
          functions: 90,
        },
        'src/rbac/*.ts': {
          lines: 95,
          statements: 95,
          functions: 100,
        },
      },
    },
  },
});
