import { defineConfig } from 'vitest/config';
// With the file extension: Vite is moving to loading config files with Node's own TypeScript
// support, which doesn't guess extensions the way a bundler does.
import { testDatabaseUrl, testRedisUrl } from './tests/test-database.ts';

// Integration tests: real Express app + real PostgreSQL 18 (the devconnect_test database) + real
// Redis (database 1). Locally: `pnpm infra:up` first. In CI, both run as service containers.
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    // Once per run: wipe the test database and apply all migrations.
    globalSetup: ['tests/global-setup.ts'],
    // In every test file: close that file's connection pool at the end.
    setupFiles: ['tests/setup.ts'],
    // All files share one database, so they run one after another, never at the same time.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      PORT: '4000',
      WEB_ORIGIN: 'http://localhost:3000',
      TRUST_PROXY_HOPS: '0',
      DATABASE_URL: testDatabaseUrl,
      REDIS_URL: testRedisUrl,
      // A fixed, public value: fine for tests, never valid anywhere else.
      JWT_ACCESS_SECRET: 'integration-tests-only-not-a-real-secret-0123456789',
      // GitHub, faked: tests/helpers/fake-github.ts serves both the OAuth and the REST endpoints
      // on this port, and accepts only these made-up credentials.
      GITHUB_CLIENT_ID: 'Ov23liIntegrationTests',
      GITHUB_CLIENT_SECRET: 'integration_tests_only_not_a_real_secret',
      GITHUB_OAUTH_URL: 'http://127.0.0.1:4011',
      GITHUB_API_URL: 'http://127.0.0.1:4011',
      // Cloudinary, faked the same way: tests/helpers/fake-cloudinary.ts.
      CLOUDINARY_CLOUD_NAME: 'integration-tests',
      CLOUDINARY_API_KEY: '123456789012345',
      CLOUDINARY_API_SECRET: 'integration_tests_only_not_real',
      CLOUDINARY_API_URL: 'http://127.0.0.1:4012',
      // Pwned Passwords, faked: tests/helpers/fake-pwned.ts.
      PWNED_PASSWORDS_URL: 'http://127.0.0.1:4013',
    },
    hookTimeout: 30_000,
  },
});
