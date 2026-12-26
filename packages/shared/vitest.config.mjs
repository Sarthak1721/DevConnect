import { defineConfig } from 'vitest/config';

// Not a .ts file: it would be typechecked with the package, and bring Node.js' types with it. This code has
// to run in browsers too, so its tsconfig leaves them out.
export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text-summary', 'html'],
      // Just below what it is, so that new code without tests is noticed. Not a goal in itself.
      thresholds: { statements: 97, branches: 94, functions: 96, lines: 98 },
    },
  },
});
