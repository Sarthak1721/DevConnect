import { defineConfig } from 'vitest/config';

// `pnpm test:coverage`: the unit and the integration tests in one run, and which lines of src they reach
// together. Most of the SQL and the controllers are reached by the integration tests only.
export default defineConfig({
  test: {
    projects: ['./vitest.config.ts', './vitest.integration.config.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/*.test.ts',
        // Run by hand, against the local database only.
        'src/db/seed/**',
        'src/**/*.d.ts',
      ],
      reporter: ['text-summary', 'html'],
      // Just below what it is, so that new code without tests is noticed. Not a goal in itself.
      thresholds: { statements: 92, branches: 90, functions: 91, lines: 93 },
    },
  },
});
