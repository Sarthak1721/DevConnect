// `pnpm e2e:serve`, and what Playwright starts before the browser tests: the BUILT app as in production,
// behind a stand-in for Vercel, with fakes for GitHub, Cloudinary and Pwned Passwords (docs/testing.md).
//
// Node.js runs this file directly. It reads no .env file, and everything secret is made up for this run.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  FAKE_CLOUDINARY_ACCOUNT,
  FakeCloudinary,
} from '../../api/tests/helpers/fake-cloudinary.ts';
import { FAKE_GITHUB_APP, FakeGithub } from '../../api/tests/helpers/fake-github.ts';
import { FakePwned } from '../../api/tests/helpers/fake-pwned.ts';
import { prepareTestDatabase, prepareTestRedis } from '../../api/tests/prepare-database.ts';
import { testDatabaseUrl, testRedisUrl } from '../../api/tests/test-database.ts';
import { LEAKED_PASSWORD, PORTS, SITE } from './addresses.ts';
import { startFakeVercel } from './fake-vercel.ts';
import { assertPortsAreFree, startNode, stopAll, waitForAnswer } from './processes.ts';

const api = fileURLToPath(new URL('../../api/', import.meta.url));
const web = fileURLToPath(new URL('../../web/', import.meta.url));

/** The integration tests' servers, with a database of our own on them. */
function withDatabase(url: string, name: string): string {
  const own = new URL(url);
  own.pathname = `/${name}`;
  return own.href;
}

async function start(): Promise<void> {
  const started = performance.now();
  if (!existsSync(`${api}dist/app.js`) || !existsSync(`${web}.next/BUILD_ID`)) {
    throw new Error('The app has no build yet: run `pnpm build` first.');
  }
  await assertPortsAreFree(PORTS);

  const databaseUrl = withDatabase(testDatabaseUrl, 'devconnect_e2e_test');
  const redisUrl = withDatabase(testRedisUrl, '2');
  const pwned = new FakePwned(PORTS.pwnedPasswords);
  pwned.leak(LEAKED_PASSWORD);
  await Promise.all([
    prepareTestDatabase(databaseUrl, { create: true }),
    prepareTestRedis(redisUrl, { empty: true }),
    new FakeGithub({ port: PORTS.github, inventAccounts: true }).start(),
    new FakeCloudinary(PORTS.cloudinary).start(),
    pwned.start(),
  ]);

  const secret = randomBytes(32).toString('base64url');
  startNode('The API', api, ['dist/server.js'], {
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',
    PORT: String(PORTS.api),
    WEB_ORIGIN: SITE,
    TRUST_PROXY_HOPS: '1',
    PROXY_SECRETS: secret,
    REQUIRE_PROXY_SECRET: 'true',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    JWT_ACCESS_SECRET: randomBytes(32).toString('base64url'),
    GITHUB_CLIENT_ID: FAKE_GITHUB_APP.clientId,
    GITHUB_CLIENT_SECRET: FAKE_GITHUB_APP.clientSecret,
    GITHUB_OAUTH_URL: `http://127.0.0.1:${PORTS.github}`,
    GITHUB_API_URL: `http://127.0.0.1:${PORTS.github}`,
    CLOUDINARY_CLOUD_NAME: FAKE_CLOUDINARY_ACCOUNT.cloudName,
    CLOUDINARY_API_KEY: FAKE_CLOUDINARY_ACCOUNT.apiKey,
    CLOUDINARY_API_SECRET: FAKE_CLOUDINARY_ACCOUNT.apiSecret,
    CLOUDINARY_API_URL: `http://127.0.0.1:${PORTS.cloudinary}`,
    PWNED_PASSWORDS_URL: `http://127.0.0.1:${PORTS.pwnedPasswords}`,
  });
  // Next.js reads apps/web/.env.local by itself; what it is given here wins.
  const next = createRequire(`${web}package.json`).resolve('next/dist/bin/next');
  const listen = ['-H', '127.0.0.1', '-p', String(PORTS.web)];
  // Next.js would hang up after 5 quiet seconds, maybe just as the stand-in sends the next request.
  startNode('Next.js', web, [next, 'start', ...listen, '--keepAliveTimeout', '50000'], {
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    API_ORIGIN: `http://127.0.0.1:${PORTS.api}`,
    PROXY_SECRET: secret,
  });

  // The stand-in opens last. Playwright starts testing as soon as its address answers, and that address only
  // asks the API: Next.js, which is ready later, has to be there by then.
  await Promise.all([
    waitForAnswer('The API', `http://127.0.0.1:${PORTS.api}/api/v1/health/ready`, {
      'x-devconnect-via': `edge:${secret}`,
    }),
    waitForAnswer('Next.js', `http://127.0.0.1:${PORTS.web}/login`),
  ]);
  await startFakeVercel({ port: PORTS.site, webPort: PORTS.web, apiPort: PORTS.api, secret });
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`DevConnect is ready at ${SITE} (after ${seconds} s). Ctrl+C stops it.`);
}

process.on('SIGINT', () => void stopAll(0));
process.on('SIGTERM', () => void stopAll(0));
start().catch((error: unknown) => {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
  console.error(error instanceof Error ? `${error.message} ${cause}` : error);
  void stopAll(1);
});
